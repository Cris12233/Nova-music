import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { readAudioMetadata } from "./audio-metadata.js";

const configured = SUPABASE_URL.startsWith("https://") && !SUPABASE_URL.includes("PEGA_AQUI") && SUPABASE_ANON_KEY.length > 30 && !SUPABASE_ANON_KEY.includes("PEGA_AQUI");
const supabase = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storage: window.localStorage } }) : null;
const NOVA_API_BASE = "https://nova-mega-server.de.deplexo.com";
const $ = id => document.getElementById(id);
let audio = $("audio");
let standbyAudio = new Audio();
audio.preload = "auto";
standbyAudio.preload = "auto";
standbyAudio.volume = 0;
let crossfadeSeconds = Number(localStorage.getItem("nova_crossfade_seconds") || 5);
if(![0,3,5,8,10,12].includes(crossfadeSeconds))crossfadeSeconds=5;
let masterVolume = Number($("volume")?.value ?? .8);
let crossfadeEpoch=0,crossfadePreparing=false,crossfadeReadyFor=null,crossfadeActive=false,crossfadeTargetIndex=-1,crossfadeElapsed=0,crossfadeLastFrame=0,crossfadeProgress=0,crossfadeFrame=0;
const crossfadeSelect=$("crossfadeSelect");
if(crossfadeSelect)crossfadeSelect.value=String(crossfadeSeconds);
if(crossfadeSelect)crossfadeSelect.addEventListener("change",()=>{
 const value=Number(crossfadeSelect.value);
 crossfadeSeconds=[0,3,5,8,10,12].includes(value)?value:5;
 localStorage.setItem("nova_crossfade_seconds",String(crossfadeSeconds));
 cancelCrossfade();
 toast(crossfadeSeconds?("Crossfade activado: "+crossfadeSeconds+" segundos"):"Crossfade desactivado");
});
// Despierta el servidor gratuito en segundo plano para reducir la espera al reproducir.
fetch(`${NOVA_API_BASE}/health`, { cache: "no-store", keepalive: true }).catch(() => {});
function getAutomaticNextTrackIndex(){
 if(!playQueue.length){
  if(!tracks.length)return -1;
  if(shuffleQueue){
   let index=Math.floor(Math.random()*tracks.length);
   if(tracks.length>1&&index===currentIndex)index=(index+1)%tracks.length;
   return index;
  }
  return (currentIndex+1)%tracks.length;
 }
 let nextIndex=getNextQueueIndex();
 if(nextIndex>=playQueue.length){
  if(repeatQueue)nextIndex=0;
  else return -1;
 }
 const song=playQueue[nextIndex];
 return song?tracks.findIndex(track=>track.id===song.id):-1;
}
function cancelCrossfade(){
 crossfadeEpoch++;
 if(crossfadeFrame)cancelAnimationFrame(crossfadeFrame);
 crossfadeFrame=0;
 crossfadePreparing=false;
 crossfadeReadyFor=null;
 crossfadeActive=false;
 crossfadeTargetIndex=-1;
 crossfadeElapsed=0;
 crossfadeLastFrame=0;
 crossfadeProgress=0;
 if(standbyAudio){
  standbyAudio.pause();
  standbyAudio.removeAttribute("src");
  standbyAudio.load();
  standbyAudio.volume=0;
 }
 if(audio)audio.volume=masterVolume;
}
function updateNowPlayingForIndex(index){
 const track=tracks[index];
 if(!track)return;
 currentIndex=index;
 activeTrackId=track.id;
 trackedPlayId=track.id;
 lastHistorySave=0;
 queueIndex=playQueue.findIndex(song=>song.id===track.id);
 $("nowTitle").textContent=track.title;
 $("nowArtist").textContent=track.artist||"Artista desconocido";
 $("nowCover").textContent="♫";
 $("nowCover").style.backgroundImage=track.cover_url?`url("${track.cover_url}")`:"";
 $("playBtn").textContent="Ⅱ";
 if(!$("fullPlayer").classList.contains("hidden")&&typeof updateFullPlayer==="function")updateFullPlayer();
}
function promoteCrossfade(){
 if(!crossfadeActive||crossfadeTargetIndex<0)return;
 const nextIndex=crossfadeTargetIndex;
 void saveListeningProgress();
 const outgoing=audio;
 audio=standbyAudio;
 standbyAudio=outgoing;
 if(crossfadeFrame)cancelAnimationFrame(crossfadeFrame);
 crossfadeFrame=0;
 crossfadeActive=false;
 crossfadeTargetIndex=-1;
 crossfadeReadyFor=null;
 crossfadePreparing=false;
 crossfadeElapsed=0;
 crossfadeLastFrame=0;
 crossfadeProgress=0;
 audio.volume=masterVolume;
 standbyAudio.pause();
 standbyAudio.removeAttribute("src");
 standbyAudio.load();
 standbyAudio.volume=0;
 updateNowPlayingForIndex(nextIndex);
 if(activeTrackId)void logSongEvent(activeTrackId,"play");
}
async function prepareCrossfade(nextIndex){
 const target=tracks[nextIndex];
 if(crossfadeSeconds<=0||!target||crossfadePreparing||crossfadeReadyFor===target.id||crossfadeActive)return;
 const sourceIndex=currentIndex,epoch=crossfadeEpoch;
 crossfadePreparing=true;
 try{
  const audioUrl=await requestPlaybackUrl(target.id);
  if(epoch!==crossfadeEpoch||sourceIndex!==currentIndex||crossfadeSeconds<=0)return;
  standbyAudio.pause();
  standbyAudio.src=audioUrl;
  standbyAudio.volume=0;
  standbyAudio.load();
  await new Promise((resolve,reject)=>{
   if(standbyAudio.readyState>=2){resolve();return;}
   let settled=false;
   const finish=(error)=>{
    if(settled)return;
    settled=true;
    clearTimeout(timer);
    standbyAudio.removeEventListener("canplay",ready);
    standbyAudio.removeEventListener("error",failed);
    error?reject(error):resolve();
   };
   const ready=()=>finish();
   const failed=()=>finish(new Error("No se pudo preparar la siguiente canción."));
   const timer=setTimeout(()=>finish(new Error("La siguiente canción tardó demasiado en cargar.")),12000);
   standbyAudio.addEventListener("canplay",ready);
   standbyAudio.addEventListener("error",failed);
  });
  if(epoch===crossfadeEpoch&&sourceIndex===currentIndex)crossfadeReadyFor=target.id;
 }catch(error){
  if(epoch===crossfadeEpoch)crossfadeReadyFor=null;
 }finally{
  if(epoch===crossfadeEpoch)crossfadePreparing=false;
 }
}
async function startCrossfade(nextIndex){
 const target=tracks[nextIndex];
 if(!target||crossfadeActive||crossfadeReadyFor!==target.id)return;
 const epoch=crossfadeEpoch;
 crossfadeActive=true;
 crossfadeTargetIndex=nextIndex;
 crossfadeElapsed=0;
 crossfadeLastFrame=0;
 crossfadeProgress=0;
 standbyAudio.volume=0;
 try{
  await standbyAudio.play();
 }catch(error){
  if(epoch===crossfadeEpoch){
   crossfadeActive=false;
   crossfadeTargetIndex=-1;
   crossfadeReadyFor=null;
   standbyAudio.pause();
   standbyAudio.removeAttribute("src");
   standbyAudio.load();
  }
  return;
 }
 if(epoch!==crossfadeEpoch)return;
 const duration=Math.max(1,crossfadeSeconds)*1000;
 const animate=(now)=>{
  if(epoch!==crossfadeEpoch||!crossfadeActive)return;
  if(!audio.paused&&!standbyAudio.paused){
   if(crossfadeLastFrame)crossfadeElapsed+=now-crossfadeLastFrame;
   crossfadeLastFrame=now;
   crossfadeProgress=Math.min(1,crossfadeElapsed/duration);
   audio.volume=masterVolume*(1-crossfadeProgress);
   standbyAudio.volume=masterVolume*crossfadeProgress;
  }else{
   crossfadeLastFrame=0;
  }
  if(crossfadeProgress>=1){promoteCrossfade();return;}
  crossfadeFrame=requestAnimationFrame(animate);
 };
 crossfadeFrame=requestAnimationFrame(animate);
}
function handleAudioEnded(event){
 if(event.currentTarget!==audio)return;
 if(crossfadeActive){promoteCrossfade();return;}
 void saveListeningProgress();
 const nextIndex=getAutomaticNextTrackIndex();
 if(nextIndex>=0)playTrack(nextIndex);
}
audio.addEventListener("ended",handleAudioEnded);
standbyAudio.addEventListener("ended",handleAudioEnded);
let tracks = [], currentIndex = -1, playlists = JSON.parse(localStorage.getItem("nova_playlists") || "[]");
let novaPopularityMap = new Map();
// La carga progresiva se limita a iPhone/iPad; Android y escritorio conservan la biblioteca completa.
const novaIsIOS=/iPhone|iPad|iPod/i.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
const libraryPageSize=novaIsIOS?30:Number.MAX_SAFE_INTEGER;
const artistPageSize=novaIsIOS?40:Number.MAX_SAFE_INTEGER;
let libraryVisibleCount=libraryPageSize;
let artistVisibleCount=artistPageSize;
let currentSession = null;
let memberApproved = false;
let downloadsAllowed = false;
let novaDeviceHeartbeat = null;
const NOVA_DEVICE_STORAGE_KEY = "nova_device_id";

function getNovaDeviceId(){
 let id=localStorage.getItem(NOVA_DEVICE_STORAGE_KEY);
 if(!id){
  if(crypto.randomUUID){
   id=crypto.randomUUID();
  }else{
   const bytes=new Uint8Array(16);
   crypto.getRandomValues(bytes);
   bytes[6]=(bytes[6]&15)|64;
   bytes[8]=(bytes[8]&63)|128;
   const hex=Array.from(bytes,value=>value.toString(16).padStart(2,"0")).join("");
   id=`${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
  }
  localStorage.setItem(NOVA_DEVICE_STORAGE_KEY,id);
 }
 return id;
}

async function registerNovaDevice(session){
 if(!supabase||!session)return {ok:false,message:"No se pudo verificar el dispositivo."};
 const {data,error}=await novaRetryNetworkRequest(()=>supabase.rpc("nova_register_device",{
  p_device_id:getNovaDeviceId(),
  p_device_label:(navigator.userAgent||"Dispositivo").slice(0,120)
 }));
 if(error)throw new Error("No se pudo comprobar el límite de dispositivos. Inténtalo de nuevo.");
 if(!data?.ok){
  if(data?.reason==="device_limit_exceeded"){
   return {ok:false,message:"Se detectaron más de 2 dispositivos simultáneos. Tu cuenta quedó suspendida temporalmente y necesita la aprobación del administrador."};
  }
  if(data?.reason==="suspended"){
   return {ok:false,message:"Tu cuenta está suspendida. Solicita al administrador que revise tu acceso."};
  }
  return {ok:false,message:"Tu cuenta todavía no está aprobada para entrar."};
 }
 if(novaDeviceHeartbeat)clearInterval(novaDeviceHeartbeat);
 novaDeviceHeartbeat=setInterval(async()=>{
  if(!currentSession||currentSession.user.id!==session.user.id)return;
  const {data:alive,error:heartbeatError}=await supabase.rpc("nova_touch_device",{p_device_id:getNovaDeviceId()});
  // Safari en iPhone puede suspender pestañas y reanudar la conexión tarde.
  // Un error temporal de red no significa que el dispositivo haya sido revocado.
  if(heartbeatError){
   console.warn("NOVA device heartbeat:",heartbeatError.message);
   return;
  }
  if(alive===false){
   clearInterval(novaDeviceHeartbeat);
   novaDeviceHeartbeat=null;
   lockMemberArea("Este dispositivo ya no tiene una sesión activa. Vuelve a iniciar sesión.");
  }
 },60000);
 return {ok:true};
}
let adminVerified = false;
let activeTrackId = null;
let trackedPlayId = null;
let lastHistorySave = 0;
let historyEntries = [];
let artistProfiles = [];
let notificationChannel = null;
let notificationChannelUserId = null;
let pendingResumeSeconds = 0;
let sleepTimerTimeout = null;
let sleepTimerMinutes = 0;
let favoriteTracks = JSON.parse(localStorage.getItem("nova_favorites") || "[]");
let playQueue = [];
let queueIndex = -1;
let repeatQueue = false;
let shuffleQueue = false;
$("shuffleBtn").onclick=()=>{
 shuffleQueue=!shuffleQueue;
 $("shuffleBtn").style.opacity=shuffleQueue?"1":"0.5";
 toast(shuffleQueue?"Modo aleatorio activado":"Modo aleatorio desactivado");
};

$("repeatBtn").onclick=()=>{
 repeatQueue=!repeatQueue;
 $("repeatBtn").style.opacity=repeatQueue?"1":"0.5";
 toast(repeatQueue?"Repetir cola activado":"Repetir cola desactivado");
};
function getNextQueueIndex(){
 if(!playQueue.length)return -1;

 if(shuffleQueue){
   if(playQueue.length===1)return 0;
   if(queueIndex<0)return Math.floor(Math.random()*playQueue.length);
   let nextIndex=Math.floor(Math.random()*(playQueue.length-1));
   if(nextIndex>=queueIndex)nextIndex++;
   return nextIndex;
  }

 return queueIndex+1;
}
async function novaRetryNetworkRequest(request,attempts=2){
 let lastError;
 for(let attempt=1;attempt<=attempts;attempt++){
  try{
   const result=await request();
   const message=result?.error?.message||"";
   if(result?.error&&/network|fetch|load failed|connection/i.test(message)&&attempt<attempts){
    await new Promise(resolve=>setTimeout(resolve,900*attempt));
    continue;
   }
   return result;
  }catch(error){
   lastError=error;
   const message=error?.message||"";
   if(!/network|fetch|load failed|connection/i.test(message)||attempt===attempts)throw error;
   await new Promise(resolve=>setTimeout(resolve,900*attempt));
  }
 }
 if(lastError)throw lastError;
 throw new Error("No se pudo completar la petición de red.");
}
function toast(msg){$("toast").textContent=msg;$("toast").classList.add("show");setTimeout(()=>$("toast").classList.remove("show"),2400)}
function time(s){if(!Number.isFinite(s))return "0:00";return `${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,"0")}`}
function openModal(id){$(id).classList.add("open")}
function closeModal(id){$(id).classList.remove("open")}
document.querySelectorAll("[data-close]").forEach(b=>b.onclick=()=>closeModal(b.dataset.close));
let adminRefreshPromise = null;
$("adminOpen").onclick=()=>{
 openModal("adminModal");
 if(adminRefreshPromise)return;
 adminRefreshPromise=refreshSession().finally(()=>{adminRefreshPromise=null;});
};
$("newPlaylist").onclick=()=>openModal("playlistModal");
function addToQueue(index){
 const song=tracks[index];
 if(!song)return;

 if(playQueue.some(t=>t.id===song.id)){
  toast("Esta canción ya está en la cola.");
  return;
 }
function renderQueue(){
 const list=$("queueList");
 const panel=$("queuePanel");

 $("queueCount").textContent=playQueue.length+" canciones";

 panel.classList.toggle("hidden",playQueue.length===0);

 if(!playQueue.length){
  list.innerHTML="";
  return;
 }

 list.innerHTML=playQueue.map((song,i)=>`
  <div class="queue-item">
   <span>${i+1}. ${escapeHtml(song.title)}</span>
   <button data-remove-queue="${i}">×</button>
  </div>
 `).join("");

 document.querySelectorAll("[data-remove-queue]").forEach(b=>{
  b.onclick=()=>{
   const removedIndex=Number(b.dataset.removeQueue);
    playQueue.splice(removedIndex,1);
    if(removedIndex<queueIndex)queueIndex--;
    else if(removedIndex===queueIndex)queueIndex=-1;
    renderQueue();
  };
 });
}
 playQueue.push(song);
 renderQueue()
 toast("Añadida a la cola: "+song.title);
}
function toggleFavorite(id){
  const exists=favoriteTracks.includes(id);

  if(exists){
    favoriteTracks=favoriteTracks.filter(x=>x!==id);
  }else{
    favoriteTracks.push(id);
  }

  localStorage.setItem("nova_favorites",JSON.stringify(favoriteTracks));
  renderTracks();
  renderRecommendations();
}
function renderFavorites(){
  const grid=$("favoritesGrid");
  const count=$("favoriteCount");
  if(!grid||!count)return;

  const favorites=tracks.filter(track=>favoriteTracks.includes(track.id));
  count.textContent=`${favorites.length} ${favorites.length===1?"canción":"canciones"}`;

  if(!favorites.length){
    grid.innerHTML='<p class="muted-text">Todavía no tienes canciones favoritas.</p>';
    return;
  }

  grid.innerHTML=favorites.map(track=>{
    const index=tracks.indexOf(track);
    const cover=track.cover_url?`background-image:url(\'${escapeAttr(track.cover_url)}\')`:"";
    const subtitle=[track.artist||"Artista desconocido",track.album].filter(Boolean).join(" · ");
    return `<article class="track-card"><div class="cover" style="${cover}"><span class="cover-symbol" ${track.cover_url?'style="display:none"':''}>♫</span><button class="card-play" data-play="${index}">▶</button></div><div class="track-info"><b>${escapeHtml(track.title)}</b><span>${escapeHtml(subtitle)}</span><div class="track-actions"><button data-favorite="${escapeAttr(track.id)}">❤️ Quitar favorito</button><button data-play="${index}">▶ Escuchar</button>${downloadsAllowed?'<a href="#" data-download="'+escapeAttr(track.id)+'">↓ Descargar</a>':'<button type="button" class="download-locked" disabled title="El administrador todavía no ha autorizado las descargas">🔒 Descarga no autorizada</button>'}<button data-queue="${index}">＋ Cola</button>${adminVerified?`<button class="admin-delete-song" data-delete-song="${escapeAttr(track.id)}">🗑 Eliminar</button>`:""}</div></div></article>`;
  }).join("");

  grid.querySelectorAll("[data-play]").forEach(button=>button.onclick=()=>playTrack(Number(button.dataset.play)));
  grid.querySelectorAll("[data-queue]").forEach(button=>button.onclick=()=>addToQueue(Number(button.dataset.queue)));
  grid.querySelectorAll("[data-favorite]").forEach(button=>button.onclick=()=>toggleFavorite(button.dataset.favorite));
  grid.querySelectorAll("[data-delete-song]").forEach(button=>button.onclick=()=>deleteSong(button.dataset.deleteSong));
  grid.querySelectorAll("[data-download]").forEach(button=>button.onclick=event=>{event.preventDefault();downloadTrack(button.dataset.download)});
}
function renderLibraryFilters(){
 const unique=(key)=>[...new Set(tracks.map(track=>(track[key]||"").trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"es",{sensitivity:"base"}));
 const fill=(id,values,placeholder)=>{
  const select=$(id);if(!select)return;
  const previous=select.value;
  select.innerHTML='<option value="">'+placeholder+'</option>'+values.map(value=>'<option value="'+escapeAttr(value)+'">'+escapeHtml(value)+'</option>').join("");
  select.value=values.includes(previous)?previous:"";
  if(!select.dataset.bound){select.addEventListener("change",()=>{libraryVisibleCount=libraryPageSize;renderTracks();});select.dataset.bound="1";}
 };
 fill("artistFilter",unique("artist"),"Todos los artistas");
 fill("albumFilter",unique("album"),"Todos los álbumes");
 const sort=$("sortFilter");
 if(sort&&!sort.dataset.bound){sort.addEventListener("change",renderTracks);sort.dataset.bound="1";}
}


let novaDiscoverMode="for-you";
let novaDiscoverQuery="";

function renderRecommendations(){renderNovaDiscover();}
function renderNovaDiscover(){
 const grid=$("recommendGrid");if(!grid)return;
 const listened=new Set(historyEntries.map(item=>item.song_id));
 const seeds=tracks.filter(track=>favoriteTracks.includes(track.id)||listened.has(track.id));
 const artists=new Set(seeds.map(track=>(track.artist||"").trim().toLowerCase()).filter(Boolean));
 let candidates=[];
 if(novaDiscoverMode==="new"){
  candidates=tracks.slice(0,16);
 }else if(novaDiscoverMode==="artists"){
  const seen=new Set();
  candidates=tracks.filter(track=>{
   const name=(track.artist||"").trim().toLowerCase();
   if(!name||seen.has(name))return false;
   seen.add(name);return true;
  }).slice(0,16);
 }else if(novaDiscoverMode==="random"){
  candidates=tracks.slice();
  for(let i=candidates.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[candidates[i],candidates[j]]=[candidates[j],candidates[i]];}
  candidates=candidates.slice(0,16);
 }else{
  candidates=tracks.filter(track=>!favoriteTracks.includes(track.id)&&!listened.has(track.id)&&artists.has((track.artist||"").trim().toLowerCase()));
  if(candidates.length<4)candidates=tracks.filter(track=>!favoriteTracks.includes(track.id)&&!listened.has(track.id));
  if(candidates.length<4)candidates=tracks.filter(track=>!favoriteTracks.includes(track.id));
  if(!candidates.length)candidates=tracks.slice();
  candidates=candidates.slice(0,16);
 }
 if(novaPopularityMap.size&&novaDiscoverMode==="for-you"){candidates=candidates.slice().sort((a,b)=>(novaPopularityMap.get(b.id)||0)-(novaPopularityMap.get(a.id)||0));}
 const query=novaDiscoverQuery.trim().toLocaleLowerCase("es");
 if(query)candidates=candidates.filter(track=>(track.title+" "+(track.artist||"")+" "+(track.album||"")).toLocaleLowerCase("es").includes(query));
 document.querySelectorAll("[data-discover-mode]").forEach(button=>{
  const active=button.dataset.discoverMode===novaDiscoverMode;
  button.classList.toggle("active",active);button.setAttribute("aria-pressed",String(active));
 });
 if(!tracks.length){grid.innerHTML='<p class="muted-text">La colección todavía no tiene canciones disponibles.</p>';return;}
 if(!candidates.length){grid.innerHTML='<p class="muted-text">No encontramos canciones con esa búsqueda. Prueba con otro título o artista.</p>';return;}
 grid.innerHTML=candidates.map(track=>{
  const index=tracks.indexOf(track),cover=track.cover_url?'background-image:url(\''+escapeAttr(track.cover_url)+'\')':"";
  const isFavorite=favoriteTracks.includes(track.id);
  return '<article class="track-card"><div class="cover" style="'+cover+'"><span class="cover-symbol" '+(track.cover_url?'style="display:none"':"")+' >♫</span><button class="card-play" data-discover-play="'+index+'" aria-label="Reproducir '+escapeAttr(track.title)+'">▶</button></div><div class="track-info"><b>'+escapeHtml(track.title)+'</b><span>'+escapeHtml([track.artist||"Artista desconocido",track.album].filter(Boolean).join(" · "))+'</span><div class="track-actions"><button data-discover-play="'+index+'">▶ Escuchar</button><button data-discover-favorite="'+escapeAttr(track.id)+'">'+(isFavorite?'❤️ Guardado':'♡ Favorito')+'</button></div></div></article>';
 }).join("");
 grid.querySelectorAll("[data-discover-play]").forEach(button=>button.onclick=()=>playTrack(Number(button.dataset.discoverPlay)));
 grid.querySelectorAll("[data-discover-favorite]").forEach(button=>button.onclick=()=>toggleFavorite(button.dataset.discoverFavorite));
}
function bindNovaDiscover(){
 const search=$("discoverSearch");
 if(search&&!search.dataset.bound){search.addEventListener("input",()=>{novaDiscoverQuery=search.value;renderNovaDiscover();});search.dataset.bound="1";}
 document.querySelectorAll("[data-discover-mode]").forEach(button=>{
  if(button.dataset.bound)return;
  button.addEventListener("click",()=>{novaDiscoverMode=button.dataset.discoverMode;renderNovaDiscover();});
  button.dataset.bound="1";
 });
 const shuffle=$("discoverShuffle");
 if(shuffle&&!shuffle.dataset.bound){shuffle.addEventListener("click",()=>{novaDiscoverMode="random";renderNovaDiscover();});shuffle.dataset.bound="1";}
}

function artistProfileFor(name){
 return artistProfiles.find(profile=>profile.artist_name.toLowerCase()===name.toLowerCase())||null;
}
function renderArtists(){
 const grid=$("artistGrid");if(!grid)return;
 const counts=new Map();
 tracks.forEach(track=>{const name=(track.artist||"").trim();if(name){const key=name.toLowerCase();const item=counts.get(key)||{name,count:0};item.count++;counts.set(key,item);}});
 const names=[...counts.values()].sort((a,b)=>a.name.localeCompare(b.name,"es",{sensitivity:"base"}));
 if(!names.length){grid.innerHTML='<p class="muted-text">Todavía no hay artistas identificados en la colección.</p>';return;}
 const visibleNames=names.slice(0,artistVisibleCount);
 grid.innerHTML=visibleNames.map(({name,count})=>{
  const profile=artistProfileFor(name);
  const avatar=profile?.avatar_url?'<img src="'+escapeAttr(profile.avatar_url)+'" alt="" loading="lazy">':'<span>'+escapeHtml(name.slice(0,1).toUpperCase())+'</span>';
  return '<button class="nova-artist-card" type="button" data-artist-profile="'+escapeAttr(name)+'"><span class="nova-artist-avatar">'+avatar+'</span><span class="nova-artist-meta"><b>'+escapeHtml(name)+'</b><small>'+(profile?.genre?escapeHtml(profile.genre)+' · ':'')+count+' '+(count===1?'canción':'canciones')+'</small></span><span class="nova-artist-arrow">↗</span></button>';
 }).join("")+(novaIsIOS&&names.length>artistVisibleCount?'<button type="button" class="outline-btn" id="loadMoreArtists">Ver más artistas</button>':"");
 grid.querySelectorAll("[data-artist-profile]").forEach(button=>button.onclick=()=>openArtistProfile(button.dataset.artistProfile));
 const more=grid.querySelector("#loadMoreArtists");if(more)more.onclick=()=>{artistVisibleCount+=artistPageSize;renderArtists();};
}
async function loadArtistProfiles(){
 if(!supabase||!memberApproved)return;
 const {data,error}=await supabase.from("nova_artist_profiles").select("artist_name,bio,genre,avatar_url,updated_at");
 if(error){console.warn("NOVA artist profiles:",error.message);artistProfiles=[];}
 else artistProfiles=data||[];
 renderArtists();
}
function openArtistProfile(name){
 const profile=artistProfileFor(name),songs=tracks.filter(track=>(track.artist||"").trim().toLowerCase()===name.toLowerCase());
 $("communityTitle").textContent=name;
 const content=$("communityContent");
 const avatar=profile?.avatar_url?'<img class="nova-profile-avatar" src="'+escapeAttr(profile.avatar_url)+'" alt="">':'<div class="nova-profile-avatar nova-profile-initial">'+escapeHtml(name.slice(0,1).toUpperCase())+'</div>';
 content.innerHTML='<div class="nova-artist-profile">'+avatar+'<div><h3>'+escapeHtml(name)+'</h3><p>'+escapeHtml(profile?.genre||"Artista independiente")+'</p></div></div><p class="nova-artist-bio">'+escapeHtml(profile?.bio||"Este artista forma parte de la colección de música inédita de NOVA MUSIC.")+'</p><div class="nova-v3-profile-actions"><button id="novaFollowArtist" class="outline-btn">＋ Seguir artista</button></div><div id="novaArtistInsights" class="nova-v3-profile-insights"></div><h4>En la colección</h4><div class="nova-profile-songs">'+songs.map(track=>'<button class="nova-profile-song" data-profile-play="'+tracks.indexOf(track)+'"><span>♫ '+escapeHtml(track.title)+'</span><small>▶ Escuchar</small></button>').join("")+'</div>'+(adminVerified?'<button id="editArtistProfile" class="outline-btn">Editar perfil de artista</button>':"");
 content.querySelectorAll("[data-profile-play]").forEach(button=>button.onclick=()=>{closeModal("communityModal");playTrack(Number(button.dataset.profilePlay));});
 const followButton=$("novaFollowArtist");
 if(followButton){
  if(!currentSession||!memberApproved)followButton.textContent="Inicia sesión para seguir";
  else void supabase.from("nova_artist_follows").select("id").eq("user_id",currentSession.user.id).eq("artist_name",name).maybeSingle().then(({data,error})=>{if(!error&&data)followButton.textContent="✓ Siguiendo";});
  followButton.onclick=()=>void toggleNovaFollow(name,followButton);
 }
 void loadNovaArtistInsights(name,$("novaArtistInsights"));
 if(adminVerified&&$("editArtistProfile"))$("editArtistProfile").onclick=()=>editArtistProfile(name,profile||{});
 openModal("communityModal");
}
function editArtistProfile(name,profile){
 const content=$("communityContent");
 content.innerHTML='<h3>Editar perfil · '+escapeHtml(name)+'</h3><label>Biografía</label><textarea id="artistBioInput" maxlength="1200" rows="4">'+escapeHtml(profile.bio||"")+'</textarea><label>Género / estilo</label><input id="artistGenreInput" maxlength="80" value="'+escapeAttr(profile.genre||"")+'" placeholder="Ej. Corridos tumbados"><label>URL de imagen (opcional)</label><input id="artistAvatarInput" type="url" maxlength="1000" value="'+escapeAttr(profile.avatar_url||"")+'" placeholder="https://…"><button id="saveArtistProfile" class="primary-btn full">Guardar perfil</button><button id="cancelArtistProfile" class="text-btn">Cancelar</button>';
 $("cancelArtistProfile").onclick=()=>openArtistProfile(name);
 $("saveArtistProfile").onclick=async()=>{
  const payload={artist_name:name,bio:$("artistBioInput").value.trim(),genre:$("artistGenreInput").value.trim(),avatar_url:$("artistAvatarInput").value.trim()||null,updated_by:currentSession.user.id,updated_at:new Date().toISOString()};
  $("saveArtistProfile").disabled=true;
  const {error}=await supabase.from("nova_artist_profiles").upsert(payload,{onConflict:"artist_name"});
  $("saveArtistProfile").disabled=false;
  if(error)return toast("No se pudo guardar el perfil: "+error.message);
  await loadArtistProfiles();toast("Perfil de artista actualizado");openArtistProfile(name);
 };
}

function renderTracks(){
 const q=$("search").value.toLowerCase();
 const artist=$("artistFilter")?.value||"",album=$("albumFilter")?.value||"",sort=$("sortFilter")?.value||"recent";
 let shown=tracks.filter(t=>(t.title+" "+(t.artist||"")+" "+(t.album||"")).toLowerCase().includes(q)&&(!artist||t.artist===artist)&&(!album||t.album===album));
 if(sort==="oldest")shown=shown.slice().reverse();
 if(sort==="title")shown=shown.slice().sort((a,b)=>a.title.localeCompare(b.title,"es",{sensitivity:"base"}));
 if(sort==="artist")shown=shown.slice().sort((a,b)=>(a.artist||"").localeCompare(b.artist||"","es",{sensitivity:"base"}));
 $("trackCount").textContent=tracks.length;
 const visible=shown.slice(0,libraryVisibleCount);
 $("trackGrid").innerHTML=shown.length?visible.map(t=>{
  const idx=tracks.indexOf(t), cover=t.cover_url?`background-image:url('${escapeAttr(t.cover_url)}')`:"";
  const subtitle=[t.artist||"Artista desconocido",t.album].filter(Boolean).join(" · ");
  

return `<article class="track-card"><div class="cover" style="${cover}"><span class="cover-symbol" ${t.cover_url?'style="display:none"':''}>♫</span><button class="card-play" data-play="${idx}">▶</button></div><div class="track-info"><b>${escapeHtml(t.title)}</b><span>${escapeHtml(subtitle)}</span><div class="track-actions"><button data-favorite="${escapeAttr(t.id)}">${favoriteTracks.includes(t.id)?"❤️":"🤍"} Favorito</button><button data-play="${idx}">▶ Escuchar</button>${downloadsAllowed?'<a href="#" data-download="'+escapeAttr(t.id)+'">↓ Descargar</a>':'<button type="button" class="download-locked" disabled title="El administrador todavía no ha autorizado las descargas">🔒 Descarga no autorizada</button>'}<button data-add="${idx}">＋ Playlist</button><button data-queue="${idx}">＋ Cola</button><button data-comments="${escapeAttr(t.id)}">💬 Comentarios</button><button data-report="${escapeAttr(t.id)}">⚑ Reportar</button>${adminVerified?`<button class="admin-delete-song" data-delete-song="${escapeAttr(t.id)}">🗑 Eliminar</button>`:""}</div></div></article>`;

  
 }).join("")+(novaIsIOS&&shown.length>libraryVisibleCount?'<button type="button" class="outline-btn" id="loadMoreTracks">Cargar más canciones</button>':""):`<div class="empty-state"><div class="empty-icon">♫</div><h3>${tracks.length?"No encontramos esa canción":"Tu escenario está listo"}</h3><p>${tracks.length?"Prueba con otro nombre, artista o álbum.":"Las canciones que publiques aparecerán aquí."}</p></div>`;
 const loadMore=$("loadMoreTracks");if(loadMore)loadMore.onclick=()=>{libraryVisibleCount+=libraryPageSize;renderTracks();};
 document.querySelectorAll("[data-play]").forEach(b=>b.onclick=()=>playTrack(Number(b.dataset.play)));
 document.querySelectorAll("[data-add]").forEach(b=>b.onclick=()=>addTrackToPlaylist(Number(b.dataset.add)));
 document.querySelectorAll("[data-queue]").forEach(b=>b.onclick=()=>addToQueue(Number(b.dataset.queue)));
 document.querySelectorAll("[data-favorite]").forEach(b=>{
  b.onclick=()=>toggleFavorite(b.dataset.favorite);
});
 document.querySelectorAll("[data-download]").forEach(b=>{
  b.onclick=event=>{event.preventDefault();downloadTrack(b.dataset.download)};
});
 document.querySelectorAll("[data-comments]").forEach(b=>b.onclick=()=>openSongComments(b.dataset.comments));
 document.querySelectorAll("[data-report]").forEach(b=>b.onclick=()=>openSongReport(b.dataset.report));
 document.querySelectorAll("[data-delete-song]").forEach(b=>b.onclick=()=>deleteSong(b.dataset.deleteSong));
renderFavorites();
 renderRecommendations();
 renderArtists();
}

function memberDisplayName(){return currentSession?.user?.user_metadata?.display_name||currentSession?.user?.email?.split("@")[0]||"Miembro NOVA";}
async function logSongEvent(songId,eventType){
 if(!supabase||!memberApproved||!currentSession||!songId)return;
 const {error}=await supabase.from("nova_song_events").insert({song_id:songId,user_id:currentSession.user.id,event_type:eventType});
 if(error)console.warn("NOVA event:",error.message);
}
async function saveListeningProgress(){
 if(!supabase||!memberApproved||!activeTrackId||!currentSession)return;
 const progress=Math.floor(audio.currentTime||0);if(progress<5)return;
 const {error}=await supabase.from("nova_listening_history").upsert({user_id:currentSession.user.id,song_id:activeTrackId,progress_seconds:progress,updated_at:new Date().toISOString()},{onConflict:"user_id,song_id"});
 if(error)console.warn("NOVA history:",error.message);
}
function renderHistory(){
 const grid=$("historyGrid");if(!grid)return;
 const entries=historyEntries.filter(item=>item.song);
 if(!entries.length){grid.innerHTML='<p class="muted-text">Tus canciones escuchadas aparecerán aquí.</p>';return;}
 grid.innerHTML=entries.map(item=>'<article class="community-history-item"><div><b>'+escapeHtml(item.song.title)+'</b><span>'+escapeHtml(item.song.artist||"Artista desconocido")+'</span><small>Continuar desde '+time(Number(item.progress_seconds)||0)+'</small></div><button class="outline-btn" data-history-play="'+escapeAttr(item.song.id)+'" data-progress="'+Number(item.progress_seconds||0)+'">▶ Continuar</button></article>').join("");
 grid.querySelectorAll("[data-history-play]").forEach(button=>button.onclick=()=>{const index=tracks.findIndex(t=>t.id===button.dataset.historyPlay);if(index<0)return toast("Esta canción ya no está disponible.");pendingResumeSeconds=Number(button.dataset.progress)||0;playTrack(index);});
}

function renderNovaWrapped(){
 const stats=$("novaWrappedStats"),feature=$("novaWrappedFeature");
 if(!stats||!feature)return;
 const entries=historyEntries.filter(item=>item.song);
 const artists=new Map();
 entries.forEach(item=>{
  const name=(item.song.artist||"Artista desconocido").trim()||"Artista desconocido";
  artists.set(name,(artists.get(name)||0)+1);
 });
 const topArtist=[...artists.entries()].sort((a,b)=>b[1]-a[1])[0];
 const latest=entries[0]?.song;
 stats.innerHTML='<div class="nova-wrapped-stat"><span>Favoritos guardados</span><strong>'+favoriteTracks.length+'</strong></div>'+
  '<div class="nova-wrapped-stat"><span>Canciones en historial</span><strong>'+entries.length+'</strong></div>'+
  '<div class="nova-wrapped-stat"><span>Artistas recientes</span><strong>'+artists.size+'</strong></div>';
 feature.innerHTML=latest
  ?'<span>Tu actividad más reciente</span><strong>'+escapeHtml(latest.title)+'</strong><small>'+escapeHtml(latest.artist||"Artista desconocido")+'</small><em>'+ (topArtist?'Artista más presente en tu historial reciente: '+escapeHtml(topArtist[0]):'')+'</em>'
  :'<span>Tu sonido reciente</span><strong>Escucha y guarda canciones para crear tu resumen.</strong>';
}
async function createNovaWrappedCard(){
 const entries=historyEntries.filter(item=>item.song);
 const artists=new Map();
 entries.forEach(item=>{
  const name=(item.song.artist||"Artista desconocido").trim()||"Artista desconocido";
  artists.set(name,(artists.get(name)||0)+1);
 });
 const topArtist=[...artists.entries()].sort((a,b)=>b[1]-a[1])[0];
 const latest=entries[0]?.song;
 const canvas=document.createElement("canvas");
 canvas.width=1080;canvas.height=1350;
 const ctx=canvas.getContext("2d");
 if(!ctx)throw new Error("Tu navegador no pudo crear la tarjeta.");
 const bg=ctx.createLinearGradient(0,0,1080,1350);
 bg.addColorStop(0,"#07172b");bg.addColorStop(.55,"#080d19");bg.addColorStop(1,"#17113a");
 ctx.fillStyle=bg;ctx.fillRect(0,0,1080,1350);
 const glow=ctx.createRadialGradient(900,150,20,900,150,650);
 glow.addColorStop(0,"rgba(0,160,255,.42)");glow.addColorStop(1,"rgba(0,160,255,0)");
 ctx.fillStyle=glow;ctx.fillRect(0,0,1080,900);
 const rounded=(x,y,w,h,r,color,stroke)=>{
  ctx.beginPath();ctx.moveTo(x+r,y);ctx.arcTo(x+w,y,x+w,y+h,r);ctx.arcTo(x+w,y+h,x,y+h,r);ctx.arcTo(x,y+h,x,y,r);ctx.arcTo(x,y,x+w,y,r);ctx.closePath();
  ctx.fillStyle=color;ctx.fill();if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=2;ctx.stroke();}
 };
 const fit=(value,maxWidth,font)=>{
  let text=String(value||"—");ctx.font=font;
  while(text.length>3&&ctx.measureText(text).width>maxWidth)text=text.slice(0,-2)+"…";
  return text;
 };
 ctx.fillStyle="#8bdcff";ctx.font="700 25px Arial";ctx.fillText("N O V A   M U S I C",76,105);
 ctx.fillStyle="#ffffff";ctx.font="700 76px Arial";ctx.fillText("MI RESUMEN",76,225);
 ctx.fillStyle="#5cc8ff";ctx.font="700 92px Arial";ctx.fillText("NOVA",76,325);
 ctx.fillStyle="#a9bad0";ctx.font="28px Arial";ctx.fillText("Mi música. Mi historia. Mi sonido.",80,385);
 const metrics=[
  ["FAVORITOS",favoriteTracks.length],
  ["EN HISTORIAL",entries.length],
  ["ARTISTAS",artists.size]
 ];
 metrics.forEach((item,index)=>{
  const x=76+index*316;
  rounded(x,470,286,205,24,"rgba(255,255,255,.07)","rgba(108,195,255,.25)");
  ctx.fillStyle="#a8c5dd";ctx.font="700 20px Arial";ctx.fillText(item[0],x+24,520);
  ctx.fillStyle="#ffffff";ctx.font="700 68px Arial";ctx.fillText(String(item[1]),x+24,615);
 });
 rounded(76,720,928,360,28,"rgba(16,49,78,.72)","rgba(88,187,255,.38)");
 ctx.fillStyle="#8bdcff";ctx.font="700 22px Arial";ctx.fillText("TU CANCIÓN MÁS RECIENTE",112,780);
 ctx.fillStyle="#ffffff";ctx.font="700 42px Arial";
 ctx.fillText(fit(latest?.title||"Tu próxima canción favorita",820,"700 42px Arial"),112,850);
 ctx.fillStyle="#b9cce0";ctx.font="28px Arial";
 ctx.fillText(fit(latest?.artist||"Sigue escuchando NOVA MUSIC",820,"28px Arial"),112,900);
 ctx.fillStyle="#8bdcff";ctx.font="700 22px Arial";ctx.fillText("ARTISTA MÁS PRESENTE EN TU HISTORIAL",112,965);
 ctx.fillStyle="#ffffff";ctx.font="700 32px Arial";
 ctx.fillText(fit(topArtist?.[0]||"Aún por descubrir",820,"700 32px Arial"),112,1015);
 ctx.fillStyle="#8da4bd";ctx.font="22px Arial";
 ctx.fillText("Basado en tus favoritos y hasta 12 registros recientes.",76,1140);
 ctx.fillStyle="#ffffff";ctx.font="700 28px Arial";ctx.fillText("NOVA MUSIC",76,1245);
 ctx.fillStyle="#55bfff";ctx.font="22px Arial";ctx.fillText("MÚSICA INÉDITA",76,1285);
 ctx.fillStyle="rgba(255,255,255,.55)";ctx.font="20px Arial";ctx.textAlign="right";ctx.fillText("COMPÁRTELO",1004,1285);ctx.textAlign="left";
 return await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error("No se pudo generar la imagen.")),"image/png"));
}
async function downloadNovaWrappedCard(){
 const blob=await createNovaWrappedCard();
 const url=URL.createObjectURL(blob);
 const link=document.createElement("a");
 link.href=url;link.download="mi-resumen-nova.png";
 document.body.appendChild(link);link.click();link.remove();
 setTimeout(()=>URL.revokeObjectURL(url),1500);
}
const novaWrappedGenerate=$("novaWrappedGenerate");
if(novaWrappedGenerate)novaWrappedGenerate.onclick=()=>{renderNovaWrapped();toast("Tu resumen NOVA está actualizado.");};
const novaWrappedDownload=$("novaWrappedDownload");
if(novaWrappedDownload)novaWrappedDownload.onclick=async()=>{
 try{await downloadNovaWrappedCard();toast("Tu tarjeta NOVA está lista.");}
 catch(error){toast(error.message||"No se pudo descargar la tarjeta.");}
};
const novaWrappedShare=$("novaWrappedShare");
if(novaWrappedShare)novaWrappedShare.onclick=async()=>{
 try{
  const blob=await createNovaWrappedCard();
  const file=new File([blob],"mi-resumen-nova.png",{type:"image/png"});
  if(navigator.share&&navigator.canShare&&navigator.canShare({files:[file]})){
   await navigator.share({files:[file],title:"Mi resumen NOVA MUSIC",text:"Este es mi resumen musical en NOVA MUSIC 🎵"});
  }else{
   await downloadNovaWrappedCard();
   toast("Tu navegador no permite compartir la imagen directamente. La descargamos para que puedas enviarla.");
  }
 }catch(error){
  if(error?.name!=="AbortError")toast(error.message||"No se pudo compartir la tarjeta.");
 }
};

function renderNotifications(items){
 const list=$("notificationsList");if(!list)return;
 $("notificationCount").textContent=String(items.filter(x=>!x.read_at).length);
 if(!items.length){list.innerHTML='<p class="muted-text">Todavía no tienes notificaciones.</p>';return;}
 list.innerHTML=items.map(item=>'<article class="community-notification '+(item.read_at?"read":"unread")+'"><div><b>'+escapeHtml(item.title)+'</b><p>'+escapeHtml(item.body||"Hay novedades en NOVA MUSIC.")+'</p><small>'+new Date(item.created_at).toLocaleString("es-MX")+'</small></div>'+(item.read_at?'':'<button class="text-btn" data-notification-read="'+escapeAttr(item.id)+'">Marcar leída</button>')+'</article>').join("");
 list.querySelectorAll("[data-notification-read]").forEach(button=>button.onclick=async()=>{const {error}=await supabase.from("nova_notifications").update({read_at:new Date().toISOString()}).eq("id",button.dataset.notificationRead).eq("user_id",currentSession.user.id);if(error)return toast("No se pudo actualizar la notificación.");void loadCommunityData();});
}
function ensureNotificationRealtime(){
 if(!supabase||!currentSession||!memberApproved)return;
 const userId=currentSession.user.id;
 if(notificationChannelUserId===userId&&notificationChannel)return;
 if(notificationChannel)supabase.removeChannel(notificationChannel);
 notificationChannelUserId=userId;
 notificationChannel=supabase.channel("nova-notifications-"+userId)
  .on("postgres_changes",{event:"INSERT",schema:"public",table:"nova_notifications",filter:"user_id=eq."+userId},payload=>{
   const item=payload.new;
   if(item?.title)toast("Nueva notificación: "+item.title);
   void loadCommunityData();
  }).subscribe();
}

async function loadCommunityData(){
 if(!supabase||!memberApproved||!currentSession)return;
 void loadNovaFollows();
 ensureNotificationRealtime();
 const [h,n]=await Promise.all([
  supabase.from("nova_listening_history").select("song_id,progress_seconds,updated_at,song:songs(id,title,artist,album,cover_url)").order("updated_at",{ascending:false}).limit(12),
  supabase.from("nova_notifications").select("id,title,body,created_at,read_at,song_id").order("created_at",{ascending:false}).limit(30)
 ]);
 if(h.error)console.warn("NOVA history:",h.error.message);else{historyEntries=h.data||[];renderHistory();renderRecommendations();renderNovaWrapped();}
 if(n.error)console.warn("NOVA notifications:",n.error.message);else renderNotifications(n.data||[]);
}
async function toggleCommentLike(commentId,liked,songId){
 if(!currentSession||!memberApproved)return;
 const request=liked
  ? supabase.from("nova_comment_likes").delete().eq("comment_id",commentId).eq("user_id",currentSession.user.id)
  : supabase.from("nova_comment_likes").insert({comment_id:commentId,user_id:currentSession.user.id});
 const {error}=await request;
 if(error)return toast("No se pudo actualizar el me gusta: "+error.message);
 await openSongComments(songId);
}
async function openSongComments(songId){
 if(!memberApproved)return;
 const song=tracks.find(t=>t.id===songId);if(!song)return;
 const content=$("communityContent");$("communityTitle").textContent="Comentarios · "+song.title;
 content.innerHTML='<p class="muted-text">Cargando comentarios…</p>';openModal("communityModal");
 const {data,error}=await supabase.from("nova_song_comments").select("id,display_name,body,created_at").eq("song_id",songId).order("created_at",{ascending:true}).limit(100);
 if(error){content.innerHTML='<p class="message">'+escapeHtml(error.message)+'</p>';return;}
 const rows=data||[];
 let likes=[];
 if(rows.length){
  const result=await supabase.from("nova_comment_likes").select("comment_id,user_id").in("comment_id",rows.map(row=>row.id));
  if(!result.error)likes=result.data||[];
  else console.warn("NOVA comment likes:",result.error.message);
 }
 content.innerHTML='<div class="community-comment-list">'+(rows.length?rows.map(row=>{
  const rowLikes=likes.filter(like=>like.comment_id===row.id),liked=rowLikes.some(like=>like.user_id===currentSession.user.id);
  return '<article class="community-comment"><b>'+escapeHtml(row.display_name||"Miembro")+'</b><p>'+escapeHtml(row.body)+'</p><small>'+new Date(row.created_at).toLocaleString("es-MX")+'</small><button class="nova-comment-like '+(liked?'liked':'')+'" type="button" data-comment-like="'+escapeAttr(row.id)+'" data-liked="'+(liked?'1':'0')+'">'+(liked?'♥':'♡')+' '+rowLikes.length+'</button></article>';
 }).join(""):'<p class="muted-text">Sé el primero en comentar esta canción.</p>')+'</div><label for="communityCommentInput">Escribe un comentario</label><textarea id="communityCommentInput" maxlength="1000" rows="3" placeholder="Comparte tu opinión…"></textarea><button id="communityCommentSend" class="primary-btn full">Publicar comentario</button>';
 content.querySelectorAll("[data-comment-like]").forEach(button=>button.onclick=()=>toggleCommentLike(button.dataset.commentLike,button.dataset.liked==="1",songId));
 $("communityCommentSend").onclick=async()=>{const body=$("communityCommentInput").value.trim();if(!body)return toast("Escribe un comentario primero.");$("communityCommentSend").disabled=true;const {error:insertError}=await supabase.from("nova_song_comments").insert({song_id:songId,user_id:currentSession.user.id,display_name:memberDisplayName(),body});$("communityCommentSend").disabled=false;if(insertError)return toast(insertError.message||"No se pudo publicar.");toast("Comentario publicado");await openSongComments(songId);};
}
async function openSongReport(songId){
 if(!memberApproved)return;
 const song=tracks.find(t=>t.id===songId);if(!song)return;
 $("communityTitle").textContent="Reportar · "+song.title;
 const content=$("communityContent");
 content.innerHTML='<label for="reportReason">Motivo del reporte</label><select id="reportReason"><option value="audio">No se reproduce el audio</option><option value="metadata">Información incorrecta</option><option value="cover">Portada incorrecta</option><option value="content">Contenido inapropiado</option><option value="other">Otro problema</option></select><label for="reportDetails">Detalles (opcional)</label><textarea id="reportDetails" maxlength="1000" rows="3" placeholder="Cuéntanos qué sucede…"></textarea><button id="sendSongReport" class="primary-btn full">Enviar reporte</button>';
 openModal("communityModal");
 $("sendSongReport").onclick=async()=>{const reason=$("reportReason").value;const details=$("reportDetails").value.trim();$("sendSongReport").disabled=true;const {error}=await supabase.from("nova_song_reports").insert({song_id:songId,user_id:currentSession.user.id,reporter_name:memberDisplayName(),reason,details:details||null});$("sendSongReport").disabled=false;if(error)return toast(error.message||"No se pudo enviar el reporte.");closeModal("communityModal");toast("Reporte enviado. Gracias por avisarnos.");};
}
async function loadAdminLoginHistory(session=currentSession){
 const list=$("adminLoginHistoryList");if(!list||!session)return;
 list.innerHTML='<p class="muted-text">Cargando accesos…</p>';
 try{
  const response=await fetch("https://nova-mega-server.de.deplexo.com/admin/login-history",{headers:{Authorization:"Bearer "+session.access_token}});
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||"No se pudo consultar el historial.");
  const entries=result.entries||[],since=Date.now()-24*60*60*1000,deviceCounts={};
  entries.filter(entry=>new Date(entry.created_at).getTime()>=since).forEach(entry=>{
   deviceCounts[entry.user_id]??=new Set();deviceCounts[entry.user_id].add(entry.device_id);
  });
  list.innerHTML=entries.length?entries.map(entry=>{
   const count=deviceCounts[entry.user_id]?.size||0;
   const warning=count>2?'<em>Más de 2 dispositivos en 24 h</em>':"";
   return '<article class="nova-login-event"><div><b>'+escapeHtml(entry.user_email||"Cuenta de miembro")+'</b><span>'+escapeHtml(entry.device_label||"Dispositivo")+'</span>'+warning+'</div><small>'+new Date(entry.created_at).toLocaleString("es-MX")+'</small></article>';
  }).join(""):'<p class="muted-text">Todavía no hay inicios de sesión registrados.</p>';
 }catch(error){list.innerHTML='<p class="muted-text">'+escapeHtml(error.message)+'</p>';}
}
$("refreshAdminLoginHistory")?.addEventListener("click",()=>void loadAdminLoginHistory());

async function loadAdminAudit(session=currentSession){
 const list=$("adminAuditList");if(!list||!session)return;
 list.innerHTML='<p class="muted-text">Cargando actividad…</p>';
 try{
  const response=await fetch("https://nova-mega-server.de.deplexo.com/admin/audit-log",{headers:{Authorization:"Bearer "+session.access_token}});
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||"No se pudo consultar la bitácora.");
  const entries=result.entries||[];
  list.innerHTML=entries.length?entries.map(entry=>{
   const details=entry.details||{},label={member_access_updated:"Acceso de miembro actualizado",song_deleted:"Canción enviada a la papelera",songs_archived:"Biblioteca archivada como respaldo",audio_uploaded_to_evogb:"Archivo subido a Evogb",song_archived:"Canción retirada del catálogo"}[entry.action]||entry.action;
   const target=details.title||details.name||entry.target_id||"—";
   return '<article class="nova-audit-row"><div><b>'+escapeHtml(label)+'</b><span>'+escapeHtml(String(target))+'</span></div><small>'+new Date(entry.created_at).toLocaleString("es-MX")+'</small></article>';
  }).join(""):'<p class="muted-text">Todavía no hay acciones registradas.</p>';
 }catch(error){list.innerHTML='<p class="muted-text">'+escapeHtml(error.message)+'</p>';}
}
$("refreshAdminAudit")?.addEventListener("click",()=>void loadAdminAudit());

async function refreshLibraryArchivePreview(){
 const status=$("libraryArchiveStatus");
 if(!status)return;
 if(!adminVerified||!currentSession){status.textContent="Inicia sesión como administrador.";return;}
 status.textContent="Comprobando los archivos de audio… Esto puede tardar un poco.";
 try{
  const response=await fetch(`${NOVA_API_BASE}/admin/songs/archive-preview`,{headers:{Authorization:"Bearer "+currentSession.access_token}});
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||"No se pudo revisar el catálogo.");
  status.textContent=result.total
   ? `Revisión terminada: ${result.playable} reproducible(s) para respaldo y ${result.failed} archivo(s) que no respondieron. Al continuar, todo saldrá del catálogo; solo las reproducibles se contabilizarán como respaldo.`
   : "El catálogo público ya está vacío. Las canciones archivadas anteriormente siguen conservadas.";
 }catch(error){status.textContent=error.message||"No se pudo revisar el catálogo.";}
}
$("refreshLibraryArchive")?.addEventListener("click",()=>void refreshLibraryArchivePreview());

async function archiveAllSongs(){
 if(!adminVerified||!currentSession)return toast("Solo el administrador puede archivar la biblioteca.");
 const status=$("libraryArchiveStatus"),button=$("archiveAllSongs");
 button.disabled=true;
 try{
  status.textContent="Comprobando los archivos de audio de toda la biblioteca…";
  const preview=await fetch(`${NOVA_API_BASE}/admin/songs/archive-preview`,{headers:{Authorization:"Bearer "+currentSession.access_token}});
  const previewData=await preview.json();
  if(!preview.ok)throw new Error(previewData.error||"No se pudo revisar el catálogo.");
  const total=Number(previewData.total)||0,playable=Number(previewData.playable)||0,failed=Number(previewData.failed)||0;
  if(!total){status.textContent="No hay canciones publicadas para revisar.";return;}
  if(!confirm(`Revisión: ${playable} canción(es) reproducibles y ${failed} que no respondieron. Se conservarán como respaldo solo las reproducibles. Todas dejarán de aparecer en el catálogo; los archivos originales de Evogb no se borrarán. ¿Continuar?`))return;
  if(prompt('Para confirmar, escribe ARCHIVAR')!=="ARCHIVAR")return;
  status.textContent="Aplicando el respaldo selectivo y vaciando el catálogo…";
  const response=await fetch(`${NOVA_API_BASE}/admin/songs/archive-all`,{method:"POST",headers:{Authorization:"Bearer "+currentSession.access_token}});
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||"No se pudo completar el respaldo.");
  status.textContent=`Proceso terminado: ${result.backed_up||0} reproducible(s) conservadas como respaldo; ${result.failed||0} no reproducible(s) excluidas del respaldo. Ningún archivo físico de Evogb fue borrado. Las próximas subidas se tratarán como canciones nuevas.`;
  toast("Respaldo selectivo terminado.");
  window.setTimeout(()=>window.location.reload(),1800);
 }catch(error){status.textContent=error.message||"No se pudo completar el respaldo.";}
 finally{button.disabled=false;}
}
$("archiveAllSongs")?.addEventListener("click",()=>void archiveAllSongs());

async function loadAdminSecurityAlerts(session=currentSession){
 const list=$("adminSecurityAlertsList");if(!list||!session)return;
 list.innerHTML='<p class="muted-text">Cargando alertas…</p>';
 try{
  const response=await fetch(`${NOVA_API_BASE}/admin/security-alerts`,{headers:{Authorization:"Bearer "+session.access_token}});
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||"No se pudieron consultar las alertas.");
  const alerts=result.alerts||[];
  list.innerHTML=alerts.length?alerts.map(alert=>
   '<article class="nova-audit-row"><div><b>Actividad sospechosa</b><span>'+escapeHtml(alert.user_email||"Cuenta sin correo")+' · '+escapeHtml(alert.song_title||"Canción no identificada")+'</span><small>'+escapeHtml(alert.reason||"Actividad inusual")+'</small></div><small>'+new Date(alert.created_at).toLocaleString("es-MX")+'</small></article>'
  ).join(""):'<p class="muted-text">No hay alertas de seguridad registradas.</p>';
 }catch(error){list.innerHTML='<p class="muted-text">'+escapeHtml(error.message)+'</p>';}
}
$("refreshAdminSecurityAlerts")?.addEventListener("click",()=>void loadAdminSecurityAlerts());

async function loadAdminInsights(session=currentSession){
 if(!supabase||!session||!$("adminInsights"))return;
 const stats=$("adminStats"),reports=$("adminReportsList");stats.textContent="Cargando estadísticas…";reports.innerHTML='<p class="muted-text">Cargando reportes…</p>';
 const [e,r]=await Promise.all([
  supabase.from("nova_song_events").select("event_type,song_id,user_id,created_at,song:songs(title,artist,album)").order("created_at",{ascending:false}).limit(5000),
  supabase.from("nova_song_reports").select("id,song_id,reporter_name,reason,details,status,created_at,song:songs(title,artist)").order("created_at",{ascending:false}).limit(100)
 ]);
 if(e.error)stats.textContent="No se pudieron cargar las estadísticas: "+e.error.message;
 else{
  const events=e.data||[],plays=events.filter(x=>x.event_type==="play").length,downloads=events.filter(x=>x.event_type==="download").length,topMap={},artistMap={};
  events.filter(x=>x.event_type==="play").forEach(x=>{
   if(!topMap[x.song_id])topMap[x.song_id]={count:0,title:x.song?.title||"Canción",artist:x.song?.artist||"Artista desconocido",album:x.song?.album||""};
   topMap[x.song_id].count++;
   const artist=(x.song?.artist||"").trim();
   if(artist){const key=artist.toLowerCase();if(!artistMap[key])artistMap[key]={name:artist,count:0};artistMap[key].count++;}
  });
  const top=Object.values(topMap).sort((x,y)=>y.count-x.count).slice(0,5);
  const topArtists=Object.values(artistMap).sort((x,y)=>y.count-x.count).slice(0,5);
  const topMax=Math.max(1,...top.map(x=>x.count));
  const artistMax=Math.max(1,...topArtists.map(x=>x.count));
  const activeSince=Date.now()-30*24*60*60*1000;
  const activeMembers=new Set(events.filter(x=>x.user_id&&new Date(x.created_at).getTime()>=activeSince).map(x=>x.user_id)).size;
  const days=Array.from({length:7},(_,i)=>{
   const date=new Date();date.setHours(0,0,0,0);date.setDate(date.getDate()-(6-i));
   const key=date.toISOString().slice(0,10);
   return {key,label:date.toLocaleDateString("es-MX",{weekday:"short"}),count:events.filter(x=>x.event_type==="play"&&String(x.created_at||"").slice(0,10)===key).length};
  });
  const max=Math.max(1,...days.map(day=>day.count));
  stats.innerHTML='<div class="community-stat-grid"><div><b>'+plays+'</b><span>Reproducciones</span></div><div><b>'+downloads+'</b><span>Descargas</span></div><div><b>'+activeMembers+'</b><span>Miembros activos · muestra 30 días</span></div></div><h4>NOVA Charts · Actividad de los últimos 7 días</h4><div class="nova-analytics-chart">'+days.map(day=>'<div class="nova-analytics-day"><span>'+day.count+'</span><div><i style="height:'+Math.max(4,Math.round(day.count/max*100))+'%"></i></div><small>'+escapeHtml(day.label)+'</small></div>').join("")+'</div><div class="nova-chart-columns"><section><h4>Top 5 canciones</h4>'+(top.length?top.map((x,i)=>'<div class="nova-chart-row"><div class="nova-chart-meta"><b><span class="nova-chart-rank">'+(i+1)+'</span>'+escapeHtml(x.title)+'</b><small>'+escapeHtml(x.artist)+(x.album?' · '+escapeHtml(x.album):'')+'</small></div><div class="nova-chart-bar"><i style="width:'+Math.round(x.count/topMax*100)+'%"></i></div><strong>'+x.count+'</strong></div>').join(""):'<p class="muted-text">Aún no hay reproducciones registradas.</p>')+'</section><section><h4>Top 5 artistas</h4>'+(topArtists.length?topArtists.map((x,i)=>'<div class="nova-chart-row"><div class="nova-chart-meta"><b><span class="nova-chart-rank">'+(i+1)+'</span>'+escapeHtml(x.name)+'</b><small>Reproducciones registradas</small></div><div class="nova-chart-bar"><i style="width:'+Math.round(x.count/artistMax*100)+'%"></i></div><strong>'+x.count+'</strong></div>').join(""):'<p class="muted-text">Aún no hay artistas con reproducciones.</p>')+'</section></div><small>Datos de hasta 5,000 eventos recientes; las cifras son una muestra, no un conteo histórico ilimitado.</small>';
 }
 if(r.error)reports.innerHTML='<p class="message">'+escapeHtml(r.error.message)+'</p>';
 else{
  const rows=r.data||[];
  reports.innerHTML=rows.length?rows.map(x=>'<article class="community-report"><div><b>'+escapeHtml(x.song?.title||"Canción")+'</b><span>'+escapeHtml(x.reporter_name||"Miembro")+' · '+escapeHtml(x.reason)+'</span><p>'+escapeHtml(x.details||"Sin detalles adicionales")+'</p><small>'+(x.status==="resolved"?"Resuelto":"Pendiente")+' · '+new Date(x.created_at).toLocaleString("es-MX")+'</small></div>'+(x.status==="resolved"?'':'<button class="outline-btn" data-report-resolve="'+escapeAttr(x.id)+'">Resolver</button>')+'</article>').join(""):'<p class="muted-text">No hay reportes todavía.</p>';
  reports.querySelectorAll("[data-report-resolve]").forEach(button=>button.onclick=async()=>{const {error}=await supabase.from("nova_song_reports").update({status:"resolved",resolved_at:new Date().toISOString()}).eq("id",button.dataset.reportResolve);if(error)return toast("No se pudo actualizar el reporte.");void loadAdminInsights(session);
  void loadAdminAudit(session);
  void loadAdminLoginHistory(session);});
 }
}
$("refreshAdminInsights")?.addEventListener("click",()=>loadAdminInsights());

function escapeHtml(s=""){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function escapeAttr(s=""){return escapeHtml(s)}
function memberAudioUrl(endpoint,id,ticket){
 return `https://nova-mega-server.de.deplexo.com/${endpoint}?id=${encodeURIComponent(id)}&ticket=${encodeURIComponent(ticket)}`;
}
async function requestPlaybackUrl(id){
 if(!currentSession?.access_token)throw new Error("Inicia sesión para reproducir.");
 const response=await fetch(`${NOVA_API_BASE}/playback-url`,{
  method:"POST",
  headers:{
   Authorization:`Bearer ${currentSession.access_token}`,
   "Content-Type":"application/json"
  },
  body:JSON.stringify({id})
 });
 const result=await response.json();
 if(!response.ok||!result.url)throw new Error(result.error||"No se pudo autorizar la reproducción.");
 let url;
 try{url=new URL(result.url);}catch{throw new Error("El servidor devolvió una URL de audio no válida.");}
 if(url.protocol!=="https:"||url.hostname!=="files.evogb.win")throw new Error("La URL de audio no pertenece a Evogb.");
 return url.href;
}
async function requestPlaybackTicket(){
 if(!currentSession?.access_token)throw new Error("Inicia sesión para reproducir o descargar.");
 const controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),18000);
 try{
  const response=await fetch("https://nova-mega-server.de.deplexo.com/playback-ticket",{
   method:"POST",
   headers:{Authorization:`Bearer ${currentSession.access_token}`},
   signal:controller.signal
  });
  const result=await response.json();
  if(!response.ok||!result.ticket)throw new Error(result.error||"No se pudo autorizar la reproducción.");
  return result.ticket;
 }catch(error){
  if(error?.name==="AbortError")throw new Error("El servidor tardó más de 18 segundos en autorizar la reproducción. Inténtalo otra vez.");
  throw error;
 }finally{
  clearTimeout(timeout);
 }
}
async function downloadTrack(id){
 if(!memberApproved)return;
 if(!downloadsAllowed)return toast("Tu cuenta todavía no tiene permiso para descargar.");
 try{
  await logSongEvent(id,"download");
  const ticket=await requestPlaybackTicket();
  window.location.assign(memberAudioUrl("download",id,ticket));
 }catch(error){
  toast(error.message||"No se pudo iniciar la descarga.");
 }
}
let lastPlaybackError=null;
async function playTrack(i){
 if(!tracks[i])return false;
 if(!memberApproved){toast("Inicia sesión con una cuenta aprobada para reproducir.");return false;}
 lastPlaybackError=null;
 cancelCrossfade();
 masterVolume=Number($("volume").value||masterVolume);
 audio.volume=masterVolume;
 currentIndex=i;
 const t=tracks[i];
 activeTrackId=t.id;
 trackedPlayId=null;
 lastHistorySave=0;
 queueIndex=playQueue.findIndex(song=>song.id===t.id);
 try{
  const audioUrl=await requestPlaybackUrl(t.id);
  if(currentIndex!==i||!memberApproved)return false;
  audio.src=audioUrl;
  audio.volume=masterVolume;
  let playTimer;
  try{
   await Promise.race([
    audio.play(),
    new Promise((_,reject)=>{playTimer=setTimeout(()=>reject(new Error("El audio tardó más de 18 segundos en comenzar. Comprueba la conexión e inténtalo otra vez.")),18000);})
   ]);
  }finally{
   clearTimeout(playTimer);
  }
 }catch(error){
  lastPlaybackError=error;
  audio.pause();
  if(currentIndex===i){
   audio.removeAttribute("src");
   audio.load();
   $("playBtn").textContent="▶";
  }
  toast(error.message||"No se pudo reproducir el audio.");
  return false;
 }
 if(currentIndex!==i)return false;
 $("nowTitle").textContent=t.title;
 $("nowArtist").textContent=t.artist||"Artista desconocido";
 $("nowCover").textContent="♫";
 $("nowCover").style.backgroundImage=t.cover_url?("url('"+t.cover_url+"')"):"";
 $("playBtn").textContent="Ⅱ";
 $("playBtn").onclick=()=>{
  if(!audio.src){if(tracks.length)void playTrack(0);return;}
  if(audio.paused){
   audio.play().catch(error=>toast(error.message||"No se pudo reanudar el audio."));
   if(crossfadeActive)standbyAudio.play().catch(()=>{});
   $("playBtn").textContent="Ⅱ";
  }else{
   audio.pause();
   if(crossfadeActive)standbyAudio.pause();
   $("playBtn").textContent="▶";
  }
 };
 $("nextBtn").onclick=()=>{
  const nextIndex=getAutomaticNextTrackIndex();
  if(nextIndex>=0)void playTrack(nextIndex);
 };
 $("prevBtn").onclick=()=>{
  if(playQueue.length&&queueIndex!==-1){
   const prevIndex=queueIndex>0?queueIndex-1:playQueue.length-1;
   const song=playQueue[prevIndex];
   const trackIndex=tracks.findIndex(track=>track.id===song.id);
   if(trackIndex!==-1)void playTrack(trackIndex);
   return;
  }
  if(tracks.length)void playTrack((currentIndex-1+tracks.length)%tracks.length);
 };
 return true;
}
function handleMainTimeUpdate(event){
 if(event.currentTarget!==audio)return;
 $("seek").value=audio.duration?audio.currentTime/audio.duration*100:0;
 $("currentTime").textContent=time(audio.currentTime);
 $("duration").textContent=time(audio.duration);
 const now=Date.now();
 if(memberApproved&&activeTrackId&&audio.currentTime>=5&&now-lastHistorySave>15000){lastHistorySave=now;void saveListeningProgress();}
 if(crossfadeSeconds>0&&audio.duration&&!crossfadeActive){
  const nextIndex=getAutomaticNextTrackIndex();
  if(nextIndex>=0){
   const nextId=tracks[nextIndex]?.id;
   if((crossfadeReadyFor&&crossfadeReadyFor!==nextId)||(crossfadeActive&&tracks[crossfadeTargetIndex]?.id!==nextId))cancelCrossfade();
   const remaining=audio.duration-audio.currentTime;
   if(remaining<=crossfadeSeconds+12&&!crossfadeReadyFor&&!crossfadePreparing)void prepareCrossfade(nextIndex);
   if(remaining<=crossfadeSeconds&&crossfadeReadyFor===nextId)void startCrossfade(nextIndex);
  }else if(crossfadeReadyFor||crossfadeActive)cancelCrossfade();
 }
}
function handleMainPlaying(event){
 if(event.currentTarget!==audio)return;
 if(!memberApproved||!activeTrackId||trackedPlayId===activeTrackId)return;
 trackedPlayId=activeTrackId;
 void logSongEvent(activeTrackId,"play");
 if(pendingResumeSeconds>0){
  const resume=pendingResumeSeconds;
  pendingResumeSeconds=0;
  audio.currentTime=Math.min(resume,Math.max(0,(audio.duration||resume)-2));
 }
}
for(const element of [audio,standbyAudio]){
 element.addEventListener("timeupdate",handleMainTimeUpdate);
 element.addEventListener("playing",handleMainPlaying);
}
$("seek").oninput=()=>{if(crossfadeActive)cancelCrossfade();if(audio.duration)audio.currentTime=Number($("seek").value)/100*audio.duration};
$("volume").oninput=()=>{
 masterVolume=Number($("volume").value);
 if(crossfadeActive){
  audio.volume=masterVolume*(1-crossfadeProgress);
  standbyAudio.volume=masterVolume*crossfadeProgress;
 }else audio.volume=masterVolume;
};

$("search").oninput=()=>{libraryVisibleCount=30;renderTracks();};

async function deleteSong(songId){
 if(!adminVerified||!currentSession)return toast("Solo el administrador puede eliminar canciones.");
 const song=tracks.find(track=>track.id===songId);
 if(!song)return;
 if(!window.confirm(`¿Eliminar “${song.title}” de NOVA MUSIC? Su canción se retirará del catálogo; el registro quedará conservado como respaldo.`))return;
 try{
  const response=await fetch(`https://nova-mega-server.de.deplexo.com/admin/songs/${encodeURIComponent(songId)}`,{
   method:"PATCH",
   headers:{Authorization:`Bearer ${currentSession.access_token}`}
  });
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||"No se pudo eliminar la canción.");
  tracks=tracks.filter(track=>track.id!==songId);
  playQueue=playQueue.filter(track=>track.id!==songId);
  favoriteTracks=favoriteTracks.filter(id=>id!==songId);
  localStorage.setItem("nova_favorites",JSON.stringify(favoriteTracks));
  if(activeTrackId===songId){
   cancelCrossfade();audio.pause();audio.removeAttribute("src");audio.load();
   activeTrackId=null;trackedPlayId=null;currentIndex=-1;
   $("nowTitle").textContent="Selecciona una canción";
   $("nowArtist").textContent="NOVA MUSIC";
  }else{currentIndex=tracks.findIndex(track=>track.id===tracks[currentIndex]?.id);}
  renderTracks();
  renderQueue();
  void loadAdminInsights();
  toast("Canción retirada del catálogo; respaldo conservado.");
 }catch(error){toast(error.message||"No se pudo eliminar la canción.");}
}

async function loadTracks(){
 if(!memberApproved)return;
 if(!supabase){$("trackGrid").innerHTML='<div class="empty-state"><div class="empty-icon">⚙</div><h3>Falta conectar Supabase</h3><p>Abre README.txt y sigue los pasos para activar tu biblioteca musical.</p></div>';return}
 const {data,error}=await supabase.from("songs").select("id,title,artist,album,cover_url").eq("is_published",true).order("created_at",{ascending:false});
 if(error){$("trackGrid").innerHTML=`<div class="empty-state"><h3>No se pudo cargar la biblioteca</h3><p>${escapeHtml(error.message)}</p></div>`;return}
 tracks=data||[];renderLibraryFilters();renderTracks();bindNovaDiscover();renderRecommendations();void loadArtistProfiles();
 void loadCommunityData();
}

async function refreshSession(){
 if(!supabase){
  $("adminMessage").textContent="Primero configura Supabase. Revisa README.txt.";
  showSession(null);
  return;
 }
 $("adminMessage").textContent="Restaurando tu sesión…";
 const {data,error}=await supabase.auth.getSession();
 if(error){
  showSession(null);
  $("adminMessage").textContent="No se pudo restaurar la sesión. Inicia sesión nuevamente.";
  return;
 }
 if(data.session){
  currentSession=data.session;
  $("authForm").classList.add("hidden");
  $("uploadPanel").classList.add("hidden");
  await checkAdminStatus(data.session);
 }else{
  showSession(null);
  $("adminMessage").textContent="Inicia sesión con tu cuenta de administrador para publicar música.";
 }
}

function showSession(session){
 currentSession=session||null;
 if(!session)adminVerified=false;

 // Una sesión válida no debe ocultar el panel de subida.
 // Supabase puede emitir TOKEN_REFRESHED mientras el administrador trabaja.
 if(session){
  $("signedEmail").textContent=session.user.email||"Cuenta conectada";
  return;
 }

 // Solo al cerrar sesión o perderla mostramos el formulario de acceso.
 $("authForm").classList.remove("hidden");
 $("uploadPanel").classList.add("hidden");
}

async function checkAdminStatus(session){
 $("adminMessage").textContent="Comprobando permisos de administrador…";
 try{
  const response=await fetch("https://nova-mega-server.de.deplexo.com/admin-status",{
   headers:{Authorization:`Bearer ${session.access_token}`}
  });
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||"Esta cuenta no es administradora");
  adminVerified=true;
  $("authForm").classList.add("hidden");
  $("uploadPanel").classList.remove("hidden");
  $("adminMessage").textContent="Administrador verificado correctamente.";
  // La biblioteca puede haberse renderizado antes de confirmar al administrador.
  // Volvemos a dibujarla para mostrar las acciones exclusivas del administrador.
  if(memberApproved)renderTracks();
  void refreshMembers(session);
  void loadAdminInsights(session);
  void loadAdminSecurityAlerts(session);
  return true;
 }catch(error){
  adminVerified=false;
  $("uploadPanel").classList.add("hidden");
  $("authForm").classList.remove("hidden");
  $("adminMessage").textContent=error.message;
  return false;
 }
}

function lockMemberArea(message){
 if(novaDeviceHeartbeat){clearInterval(novaDeviceHeartbeat);novaDeviceHeartbeat=null;}
 memberApproved=false;
 downloadsAllowed=false;
 if(notificationChannel){supabase?.removeChannel(notificationChannel);notificationChannel=null;notificationChannelUserId=null;}
 document.body.classList.add("access-locked");
 $("memberGate").classList.remove("hidden");
 tracks=[];
 currentIndex=-1;
 cancelCrossfade();
 audio.pause();
 audio.removeAttribute("src");
 audio.load();
 $("trackGrid").innerHTML='<div class="empty-state"><h3>Biblioteca privada</h3><p>Inicia sesión con una cuenta aprobada para descubrir la música.</p></div>';
 $("memberGateMessage").textContent=message||"Tu acceso será habilitado cuando el administrador apruebe tu solicitud.";
 $("memberRefreshBtn").classList.toggle("hidden",!currentSession);
 $("memberLogoutBtn").classList.toggle("hidden",!currentSession);
}

let memberAccessCheckPromise=null;
let memberAccessCheckUserId=null;
let memberAccessCheckGeneration=0;

function checkMemberAccess(session){
 if(!session){
  memberAccessCheckGeneration++;
  memberAccessCheckPromise=null;
  memberAccessCheckUserId=null;
  currentSession=null;
  lockMemberArea("Inicia sesión o solicita acceso para entrar a NOVA MUSIC.");
  return Promise.resolve(false);
 }
 // Evita repetir el registro del dispositivo y volver a descargar/renderizar
 // toda la biblioteca cuando Safari/iOS emite eventos de sesión duplicados.
 if(memberApproved&&currentSession?.user?.id===session.user.id){
  currentSession=session;
  return Promise.resolve(true);
 }
 if(memberAccessCheckPromise&&memberAccessCheckUserId===session.user.id){
  currentSession=session;
  return memberAccessCheckPromise;
 }

 const generation=++memberAccessCheckGeneration;
 currentSession=session;
 memberAccessCheckUserId=session.user.id;
 $("memberGateMessage").textContent="Verificando tu dispositivo y tu acceso…";

 const task=(async()=>{
  try{
   const deviceCheck=await registerNovaDevice(session);
   if(generation!==memberAccessCheckGeneration)return false;
   if(!deviceCheck.ok)throw new Error(deviceCheck.message);
   let response;
   try{
    response=await novaRetryNetworkRequest(()=>fetch("https://nova-mega-server.de.deplexo.com/member-status",{
     headers:{Authorization:`Bearer ${session.access_token}`}
    }));
   }catch(networkError){
    throw new Error("No se pudo conectar con el servidor de acceso de NOVA MUSIC. Espera unos segundos y vuelve a intentarlo.");
   }
   if(generation!==memberAccessCheckGeneration)return false;
   const result=await response.json();
   if(!response.ok)throw new Error(result.error||"Tu cuenta está pendiente de aprobación.");
   memberApproved=true;
   downloadsAllowed=Boolean(result.downloads_allowed||result.admin);
   const loginLogKey="nova_login_logged_"+session.user.id;
   if(!sessionStorage.getItem(loginLogKey)){
    fetch("https://nova-mega-server.de.deplexo.com/member-login-event",{
     method:"POST",
     headers:{Authorization:`Bearer ${session.access_token}`,"Content-Type":"application/json"},
     body:JSON.stringify({device_id:getNovaDeviceId(),device_label:(navigator.userAgent||"Dispositivo").slice(0,120)})
    }).then(response=>{if(response.ok)sessionStorage.setItem(loginLogKey,"1");}).catch(error=>console.warn("NOVA login history:",error.message));
   }
   document.body.classList.remove("access-locked");
   $("memberGate").classList.add("hidden");
   await loadTracks();
   return true;
  }catch(error){
   if(generation===memberAccessCheckGeneration)lockMemberArea(error.message);
   return false;
  }
 })();

 memberAccessCheckPromise=task;
 task.finally(()=>{
  if(memberAccessCheckPromise===task){
   memberAccessCheckPromise=null;
   memberAccessCheckUserId=null;
  }
 });
 return task;
}

let memberDirectory = [];
let memberFilter = "pending";

function renderMemberDirectory(){
 const list=$("memberRequestsList");
 const counts={pending:0,approved:0,rejected:0,suspended:0};
 memberDirectory.forEach(member=>{if(counts[member.status]!==undefined)counts[member.status]++;});
 const filters=[
  ["pending","Pendientes"],["approved","Aprobados"],
  ["rejected","Rechazados"],["suspended","Suspendidos"]
 ];
 const tabs=$("memberStatusFilters");
 if(tabs){
  tabs.innerHTML=filters.map(([status,label])=>`<button type="button" class="member-filter ${memberFilter===status?"active":""}" data-member-filter="${status}"><span>${label}</span><b>${counts[status]}</b></button>`).join("");
  tabs.querySelectorAll("[data-member-filter]").forEach(button=>{
   button.onclick=()=>{memberFilter=button.dataset.memberFilter;renderMemberDirectory();};
  });
 }
 const visible=memberDirectory.filter(member=>member.status===memberFilter);
 if(!visible.length){
  list.innerHTML=`<div class="member-empty"><b>No hay usuarios ${({pending:"pendientes",approved:"aprobados",rejected:"rechazados",suspended:"suspendidos"})[memberFilter]}.</b><span>Cuando haya cuentas en esta categoría aparecerán aquí.</span></div>`;
  return;
 }
 list.innerHTML=visible.map(member=>{
  const name=escapeHtml(member.display_name||"Sin nombre");
  const email=escapeHtml(member.email||"");
  const status=member.status;
  const statusLabel={pending:"Pendiente",approved:"Aprobado",rejected:"Rechazado",suspended:"Suspendido"}[status]||status;
  const securityNote=member.suspension_reason==="device_limit_exceeded"?"Bloqueo automático: se detectaron más de 2 dispositivos.": "";
  const actions=status==="pending"
   ? '<button data-status="approved" class="member-approve">Aprobar</button><button data-status="rejected" class="member-reject">Rechazar</button>'
   : status==="approved"
     ? '<button data-status="suspended" class="member-suspend">Suspender</button>'
     : '<button data-status="approved" class="member-approve">Dar acceso</button>';
  const devicesButton=(status==="approved"||status==="suspended")?' <button data-member-devices="1" class="member-suspend">Ver dispositivos</button>':"";
  const downloadAction=status==="approved"
   ? `<div class="member-download-access"><small>Descargas: <b>${member.download_enabled===true?"Permitidas":"Bloqueadas"}</b></small><button type="button" class="member-suspend" data-download-permission="${member.download_enabled===true?"false":"true"}">${member.download_enabled===true?"Retirar permiso":"Permitir descargas"}</button></div>`
   : "";
  return `<div class="member-request-row"><div class="member-request-info"><b>${name}</b><span>${email}</span><small class="member-state state-${status}">${statusLabel}</small>${securityNote?`<small>${securityNote}</small>`:""}<div class="member-device-details" data-device-details></div></div><div class="member-request-actions" data-user-id="${escapeAttr(member.user_id)}">${actions}${devicesButton}${downloadAction}</div></div>`;
 }).join("");
 list.querySelectorAll(".member-request-actions button[data-status]").forEach(button=>{
  button.onclick=()=>updateMemberStatus(button.parentElement.dataset.userId,button.dataset.status);
 });
 list.querySelectorAll("[data-member-devices]").forEach(button=>{
  button.onclick=()=>loadMemberDevices(button.parentElement.dataset.userId,button.closest(".member-request-row").querySelector("[data-device-details]"));
 });
 list.querySelectorAll("[data-download-permission]").forEach(button=>{
  button.onclick=()=>updateMemberDownloadPermission(button.parentElement.parentElement.dataset.userId,button.dataset.downloadPermission==="true");
 });
}

async function updateMemberDownloadPermission(userId,allowed){
 const session=currentSession;
 if(!session)return;
 try{
  const response=await fetch(`https://nova-mega-server.de.deplexo.com/admin/members/${encodeURIComponent(userId)}/download-permission`,{
   method:"PATCH",
   headers:{Authorization:`Bearer ${session.access_token}`,"Content-Type":"application/json"},
   body:JSON.stringify({allowed})
  });
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||"No se pudo actualizar el permiso");
  toast(allowed?"Permiso de descarga concedido":"Permiso de descarga retirado");
  await refreshMembers(session);
 }catch(error){
  toast(error.message);
 }
}

async function refreshMembers(session=currentSession){
 const panel=$("memberRequests");
 const list=$("memberRequestsList");
 if(!panel||!session)return;
 panel.classList.remove("hidden");
 list.innerHTML='<p class="muted-text">Cargando usuarios…</p>';
 try{
  const response=await fetch("https://nova-mega-server.de.deplexo.com/admin/members",{
   headers:{Authorization:`Bearer ${session.access_token}`}
  });
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||"No se pudieron cargar los usuarios");
  memberDirectory=result.members||[];
  renderMemberDirectory();
 }catch(error){
  list.innerHTML=`<p class="message">${escapeHtml(error.message)}</p>`;
 }
}

async function loadMemberDevices(userId,target){
 if(!currentSession||!target)return;
 target.textContent="Consultando dispositivos…";
 try{
  const response=await fetch(`https://nova-mega-server.de.deplexo.com/admin/members/${encodeURIComponent(userId)}/devices`,{
   headers:{Authorization:`Bearer ${currentSession.access_token}`}
  });
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||"No se pudieron consultar los dispositivos");
  const devices=result.devices||[];
  target.innerHTML=devices.length?devices.map(device=>{
   const label=escapeHtml(device.device_label||"Dispositivo sin identificar");
   const lastSeen=new Date(device.last_seen).toLocaleString("es-MX");
   const active=!device.revoked_at;
   return '<div class="nova-device-row"><small>'+label+' · Última actividad: '+escapeHtml(lastSeen)+(active?'':' · Revocado')+'</small>'+(active?'<button type="button" class="nova-revoke-device" data-revoke-device="'+escapeAttr(device.device_id)+'">Revocar</button>':'')+'</div>';
  }).join(""):"<small>No hay dispositivos registrados.</small>";
  target.querySelectorAll("[data-revoke-device]").forEach(button=>button.onclick=async()=>{
   if(!confirm("¿Revocar este dispositivo? Se cerrará el acceso en él cuando renueve su sesión."))return;
   button.disabled=true;
   try{
    const revoke=await fetch(`https://nova-mega-server.de.deplexo.com/admin/members/${encodeURIComponent(userId)}/devices/${encodeURIComponent(button.dataset.revokeDevice)}/revoke`,{
     method:"POST",headers:{Authorization:`Bearer ${currentSession.access_token}`}
    });
    const result=await revoke.json();
    if(!revoke.ok)throw new Error(result.error||"No se pudo revocar el dispositivo");
    toast("Dispositivo revocado");await loadMemberDevices(userId,target);
   }catch(error){button.disabled=false;toast(error.message);}
  });
 }catch(error){target.textContent=error.message;}
}

async function updateMemberStatus(userId,status){
 const session=currentSession;
 if(!session)return;
 try{
  const response=await fetch(`https://nova-mega-server.de.deplexo.com/admin/members/${encodeURIComponent(userId)}`,{
   method:"PATCH",
   headers:{
    Authorization:`Bearer ${session.access_token}`,
    "Content-Type":"application/json"
   },
   body:JSON.stringify({status})
  });
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||"No se pudo actualizar el acceso");
  toast(status==="approved"?"Cuenta aprobada":status==="rejected"?"Solicitud rechazada":status==="suspended"?"Cuenta suspendida":"Estado actualizado");
  await refreshMembers(session);
 }catch(error){
  toast(error.message);
 }
}

$("refreshMembersBtn").onclick=()=>refreshMembers();

$("memberLoginBtn").onclick=async()=>{
 const button=$("memberLoginBtn");
 if(!supabase)return $("memberGateMessage").textContent="Supabase no está configurado.";
 if(button)button.disabled=true;
 $("memberGateMessage").textContent="Conectando e iniciando sesión…";
 try{
  const {data,error}=await novaRetryNetworkRequest(()=>supabase.auth.signInWithPassword({
   email:$("memberLoginEmail").value.trim(),
   password:$("memberLoginPassword").value
  }));
  if(error){
   const networkError=/network|fetch|load failed|connection/i.test(error.message||"");
   $("memberGateMessage").textContent=networkError
    ?"No se pudo conectar con el servicio de inicio de sesión. Comprueba tu conexión e inténtalo de nuevo."
    :error.message;
   return;
  }
  await checkMemberAccess(data.session);
 }catch(error){
  const message=error?.message||"Error desconocido";
  $("memberGateMessage").textContent=/network|fetch|load failed|connection/i.test(message)
   ?"No se pudo establecer conexión para iniciar sesión. Inténtalo de nuevo en unos segundos."
   :message;
 }finally{
  if(button)button.disabled=false;
 }
};

$("memberRefreshBtn").onclick=async()=>{
 if(currentSession)await checkMemberAccess(currentSession);
};
$("memberLogoutBtn").onclick=async()=>{
 if(currentSession?.user?.id)sessionStorage.removeItem("nova_login_logged_"+currentSession.user.id);
 if(supabase)await supabase.auth.signOut();
 showSession(null);
 lockMemberArea("Sesión cerrada. Inicia sesión o solicita acceso para entrar.");
};

$("memberRegisterBtn").onclick=async()=>{
 if(!supabase)return $("memberGateMessage").textContent="Supabase no está configurado.";
 const displayName=$("memberName").value.trim();
 const email=$("memberEmail").value.trim();
 const password=$("memberPassword").value;
 if(!displayName||!email||password.length<6){
  $("memberGateMessage").textContent="Escribe tu nombre, un correo válido y una contraseña de al menos 6 caracteres.";
  return;
 }
 $("memberRegisterBtn").disabled=true;
 $("memberGateMessage").textContent="Enviando tu solicitud…";
 const {data,error}=await supabase.auth.signUp({
  email,password,options:{data:{display_name:displayName}}
 });
 $("memberRegisterBtn").disabled=false;
 if(error){$("memberGateMessage").textContent=error.message;return}
 if(data.session){
  currentSession=data.session;
  lockMemberArea("¡Solicitud enviada! Tu cuenta quedó pendiente de aprobación. Te avisaremos cuando puedas entrar.");
 }else{
  $("memberGateMessage").textContent="¡Solicitud creada! Revisa tu correo si Supabase te pide confirmar la dirección. Después podrás iniciar sesión; el acceso seguirá pendiente hasta que el administrador te apruebe.";
 }
};

$("loginBtn").onclick=async()=>{
 if(!supabase){
  $("adminMessage").textContent="Configura Supabase primero (README.txt).";
  return;
 }
 $("adminMessage").textContent="Verificando…";
 const {data,error}=await supabase.auth.signInWithPassword({
  email:$("email").value,
  password:$("password").value
 });
 if(error){$("adminMessage").textContent=error.message;return}
 showSession(data.session);
 const isAdmin=await checkAdminStatus(data.session);
 if(!isAdmin){
  $("adminMessage").textContent="Esta cuenta no tiene permisos de administrador. Usa el acceso de miembro.";
 }
};

$("logoutBtn").onclick=async()=>{
 if(supabase)await supabase.auth.signOut();
 showSession(null);
 lockMemberArea("Sesión cerrada. Inicia sesión o solicita acceso para entrar.");
 toast("Sesión cerrada");
};

const audioTypes = new Set(["audio/mpeg","audio/mp3","audio/wav","audio/x-wav","audio/mp4","audio/aac","audio/ogg","audio/flac"]);
function safeName(name){return name.normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-zA-Z0-9._-]/g,"_")}
function titleFromFile(name){
 let title=name.replace(/\.[^.]+$/," ").replace(/[._-]+/g," ").trim();
 title=title.replace(/^(?:(?:audio|nota de voz|voice message)\s+de\s+)?(?:whatsapp|telegram)(?:\s+(?:audio|ptt|voice message|nota de voz))?\s*[-–—_:]*\s*/i,"").trim();
 title=title.replace(/^(?:audio|nota de voz|voice message)\s+(?:whatsapp|telegram)\s*[-–—_:]*\s*/i,"").trim();
 return title||"Audio sin título";
}
function setBulkSummary(message){$("bulkSummary").textContent=message}
let bulkQueueItems=[];
let bulkQueuePage=0;
const BULK_QUEUE_PAGE_SIZE=50;
function renderBulkQueuePage(){
 const start=bulkQueuePage*BULK_QUEUE_PAGE_SIZE;
 const end=Math.min(start+BULK_QUEUE_PAGE_SIZE,bulkQueueItems.length);
 $("bulkQueue").innerHTML=bulkQueueItems.slice(start,end).map((item,offset)=>{
  const index=start+offset;
  return '<div class="queue-row" id="queue-'+index+'"><span class="queue-name">'+escapeHtml(item.file.name)+'</span><span class="queue-status '+item.kind+'">'+escapeHtml(item.status)+'</span></div>';
 }).join("")+'<div class="bulk-queue-pagination"><button class="outline-btn" type="button" id="bulkQueuePrev" '+(bulkQueuePage===0?'disabled':'')+'>Anterior</button><span>'+(start+1)+'–'+end+' de '+bulkQueueItems.length+'</span><button class="outline-btn" type="button" id="bulkQueueNext" '+(end>=bulkQueueItems.length?'disabled':'')+'>Siguiente</button></div>';
 $("bulkQueuePrev")?.addEventListener("click",()=>{bulkQueuePage=Math.max(0,bulkQueuePage-1);renderBulkQueuePage();});
 $("bulkQueueNext")?.addEventListener("click",()=>{bulkQueuePage=Math.min(Math.ceil(bulkQueueItems.length/BULK_QUEUE_PAGE_SIZE)-1,bulkQueuePage+1);renderBulkQueuePage();});
}
function drawQueue(items){
 bulkQueueItems=items.map(item=>({file:item.file,status:"En espera",kind:"pending"}));
 bulkQueuePage=0;renderBulkQueuePage();
}
function updateQueue(i,status,kind="pending"){
 const item=bulkQueueItems[i];if(!item)return;
 item.status=status;item.kind=kind;
 const targetPage=Math.floor(i/BULK_QUEUE_PAGE_SIZE);
 if(targetPage!==bulkQueuePage){bulkQueuePage=targetPage;renderBulkQueuePage();return;}
 const row=$("queue-"+i);if(!row)return;
 const tag=row.querySelector(".queue-status");tag.textContent=status;tag.className="queue-status "+kind;
}
function setProgress(done,total){const pct=total?Math.round(done/total*100):0;$("bulkProgress").style.width=pct+"%";$("bulkProgressText").textContent=`${done} de ${total} canciones procesadas (${pct}%)`}
function selectedBatch(){
 const individual=Array.from($("bulkFiles").files||[]);
 const folder=Array.from($("folderFiles").files||[]);
 const files=folder.length?folder:individual;
 return files.map(file=>({file,relativePath:file.webkitRelativePath||file.name,fromFolder:folder.length>0}));
}

let bulkMetadataByFile = new Map();
let bulkMetadataRequest = 0;
let bulkMetadataFiles = [];
let bulkMetadataItems = [];
let bulkMetadataPage = 0;
const BULK_METADATA_PAGE_SIZE = 25;
const BULK_METADATA_READ_CHUNK_SIZE = 8;
function folderAlbumForItem(item){
 const parts=item.relativePath.split("/").filter(Boolean);
 return item.fromFolder&&parts.length>1?parts[0]:"";
}
function metadataForItem(item){
 const saved=bulkMetadataByFile.get(item.file)||{};
 return {title:saved.title||titleFromFile(item.file.name),artist:saved.artistEdited?saved.artist:(saved.artist||$("bulkArtist").value.trim()||"Artista desconocido"),album:saved.albumEdited?saved.album:($("bulkAlbum").value.trim()||saved.album||folderAlbumForItem(item)||null)};
}
function renderBulkMetadataPage(){
 const rows=$("bulkMetadataRows");
 if(!rows||!bulkMetadataItems.length)return;
 const total=bulkMetadataItems.length;
 const pageCount=Math.ceil(total/BULK_METADATA_PAGE_SIZE);
 bulkMetadataPage=Math.min(Math.max(0,bulkMetadataPage),pageCount-1);
 const start=bulkMetadataPage*BULK_METADATA_PAGE_SIZE;
 const end=Math.min(start+BULK_METADATA_PAGE_SIZE,total);
 rows.innerHTML=bulkMetadataItems.slice(start,end).map((item,offset)=>{
  const index=start+offset;
  const meta=metadataForItem(item);
  const hasTags=!!(meta.artist||meta.album||meta.title!==titleFromFile(item.file.name));
  return '<article class="bulk-metadata-row" data-metadata-row="'+index+'"><div class="bulk-metadata-file"><b>'+escapeHtml(item.file.name)+'</b><small>'+(hasTags?"Datos detectados o completados":"Sin etiquetas ID3; puedes completar los datos")+'</small></div><label>Título<input type="text" data-meta-field="title" data-meta-index="'+index+'" value="'+escapeAttr(meta.title)+'"></label><label>Artista<input type="text" data-meta-field="artist" data-meta-index="'+index+'" value="'+escapeAttr(meta.artist)+'" placeholder="Artista desconocido"></label><label>Álbum<input type="text" data-meta-field="album" data-meta-index="'+index+'" value="'+escapeAttr(meta.album||"")+'" placeholder="Sin álbum"></label></article>';
 }).join("")+'<div class="bulk-metadata-pagination"><button class="outline-btn" type="button" id="bulkMetadataPrev" '+(bulkMetadataPage===0?'disabled':'')+'>Anterior</button><span>'+(start+1)+'–'+end+' de '+total+' canciones</span><button class="outline-btn" type="button" id="bulkMetadataNext" '+(end>=total?'disabled':'')+'>Siguiente</button></div>';
 rows.querySelectorAll("[data-meta-field]").forEach(input=>{
  input.addEventListener("input",()=>{
   const item=bulkMetadataItems[Number(input.dataset.metaIndex)];
   if(!item)return;
   const saved=bulkMetadataByFile.get(item.file)||{};
   saved[input.dataset.metaField]=input.value.trim();
   saved[input.dataset.metaField+"Edited"]=true;
   bulkMetadataByFile.set(item.file,saved);
  });
 });
 $("bulkMetadataPrev").onclick=()=>{bulkMetadataPage=Math.max(0,bulkMetadataPage-1);renderBulkMetadataPage();};
 $("bulkMetadataNext").onclick=()=>{bulkMetadataPage=Math.min(pageCount-1,bulkMetadataPage+1);renderBulkMetadataPage();};
}
async function prepareBulkMetadata(){
 const request=++bulkMetadataRequest;
 const batch=selectedBatch();
 const preview=$("bulkMetadataPreview");
 const rows=$("bulkMetadataRows");
 if(!preview||!rows)return;
 if(!batch.length){preview.classList.add("hidden");rows.innerHTML="";bulkMetadataByFile=new Map();bulkMetadataFiles=[];bulkMetadataItems=[];bulkMetadataPage=0;return;}
 const sameSelection=batch.length===bulkMetadataFiles.length&&batch.every((item,index)=>item.file===bulkMetadataFiles[index]);
 if(sameSelection&&bulkMetadataByFile.size===batch.length){preview.classList.remove("hidden");renderBulkMetadataPage();return;}
 preview.classList.remove("hidden");
 rows.innerHTML='<p class="muted-text">Leyendo etiquetas en grupos pequeños para proteger la memoria del teléfono…</p>';
 const next=new Map();
 for(let offset=0;offset<batch.length;offset+=BULK_METADATA_READ_CHUNK_SIZE){
  const chunk=batch.slice(offset,offset+BULK_METADATA_READ_CHUNK_SIZE);
  const entries=await Promise.all(chunk.map(async item=>{
   const supported=/\.mp3$/i.test(item.file.name);
   const tags=supported?await readAudioMetadata(item.file):{};
   return {item,tags};
  }));
  if(request!==bulkMetadataRequest)return;
  for(const entry of entries){next.set(entry.item.file,{title:entry.tags.title||titleFromFile(entry.item.file.name),artist:entry.tags.artist||"",album:entry.tags.album||""});}
  const processed=Math.min(offset+chunk.length,batch.length);
  rows.innerHTML='<p class="muted-text">Leyendo metadatos: '+processed.toLocaleString("es-MX")+' de '+batch.length.toLocaleString("es-MX")+' canciones…</p>';
  await new Promise(resolve=>setTimeout(resolve,0));
 }
 if(request!==bulkMetadataRequest)return;
 bulkMetadataByFile=next;bulkMetadataFiles=batch.map(item=>item.file);bulkMetadataItems=batch;bulkMetadataPage=0;
 renderBulkMetadataPage();
}
$("bulkFiles").onchange=()=>{if($("bulkFiles").files.length){$("folderFiles").value="";setBulkSummary(`${$("bulkFiles").files.length} archivo(s) seleccionados`)}};
$("folderFiles").onchange=()=>{if($("folderFiles").files.length){$("bulkFiles").value="";setBulkSummary(`${$("folderFiles").files.length} archivo(s) encontrados en la carpeta`)}};

// Subida directa a Evogb. Cada etapa informa el fallo real para distinguir CORS/red
// del POST de archivo y de la consulta de metadata posterior.
async function uploadAudioDirectToEvogb(file){
 // Evogb exige fragmentos secuenciales; el último devuelve el ID y la URL.
 const chunkSize=8*1024*1024;
 const totalChunks=Math.max(1,Math.ceil(file.size/chunkSize));
 const uploadId="nm_"+crypto.randomUUID().replace(/-/g,"");
 let finalPayload=null;

 for(let chunkIndex=0;chunkIndex<totalChunks;chunkIndex++){
  const start=chunkIndex*chunkSize;
  const end=Math.min(start+chunkSize,file.size);
  const chunk=file.slice(start,end,file.type||"application/octet-stream");
  const form=new FormData();
  form.append("file",chunk,file.name);
  form.append("uploadId",uploadId);
  form.append("chunkIndex",String(chunkIndex));
  form.append("totalChunks",String(totalChunks));
  form.append("author","NOVA MUSIC");
  form.append("urlMode","custom_path");
  form.append("customPathName","nova-music/canciones");
  form.append("permanent","true");
  form.append("expireValue","0");
  form.append("description","novamusic_catalogo_oficial");

  let response;
  try{
   response=await fetch("https://evogb.win/api/upload",{method:"POST",mode:"cors",body:form});
  }catch(error){
   console.error("NOVA Evogb chunk upload:",{uploadId,chunkIndex,totalChunks,error});
   throw new Error(`Falló la conexión/CORS al enviar el fragmento ${chunkIndex+1} de ${totalChunks} a Evogb. No se confirmó el resultado; no vuelvas a subir este archivo hasta revisar Evogb.`);
  }
  const payload=await response.json().catch(()=>null);
  if(!response.ok||payload?.success===false){
   console.error("NOVA Evogb chunk response:",response.status,payload);
   throw new Error(payload?.message||payload?.error||`Evogb rechazó el fragmento ${chunkIndex+1}/${totalChunks} (HTTP ${response.status}).`);
  }
  if(chunkIndex<totalChunks-1){
   if(payload?.success!==true){
    throw new Error(`Evogb no confirmó el fragmento intermedio ${chunkIndex+1}/${totalChunks}.`);
   }
  }else{
   finalPayload=payload;
  }
 }

 const data=finalPayload?.data&&typeof finalPayload.data==="object"?finalPayload.data:finalPayload;
 const id=data?.id||data?.file_id||data?.fileId;
 const url=data?.url||data?.file_url||data?.download_url;
 if(finalPayload?.success!==true||!id||!url){
  throw new Error("Evogb recibió los fragmentos, pero la respuesta final no devolvió success, ID y URL. No vuelvas a subir el archivo hasta revisar Evogb.");
 }
 let validUrl=false;
 try{const parsed=new URL(url);validUrl=parsed.protocol==="https:"&&parsed.hostname==="files.evogb.win";}catch{}
 if(!validUrl)throw new Error(`Evogb devolvió una URL pública no válida para el archivo ID ${id}.`);

 let metadataResponse;
 try{
  metadataResponse=await fetch("https://evogb.win/api/metadata/"+encodeURIComponent(id),{method:"GET",mode:"cors",cache:"no-store"});
 }catch(error){
  console.error("NOVA Evogb metadata request (file already uploaded):",error,id);
  throw new Error(`El archivo ya llegó a Evogb (ID: ${id}), pero falló GET /api/metadata. No lo vuelvas a subir; falta verificar su permanencia.`);
 }
 const metadataPayload=await metadataResponse.json().catch(()=>null);
 const metadata=metadataPayload?.data;
 if(!metadataResponse.ok||metadataPayload?.success!==true||metadata?.expires_at!==null||metadata?.description!=="novamusic_catalogo_oficial"){
  throw new Error(`El archivo llegó a Evogb (ID: ${id}), pero GET /api/metadata no confirmó success:true, expires_at:null y description oficial (HTTP ${metadataResponse.status}). No lo vuelvas a subir hasta revisar ese ID.`);
 }
 return {audio_url:url,audio_path:"evogb:"+id,evogb_id:id};
}

async function uploadWithRetry(bucket,path,file,contentType){
 let lastError;
 for(let attempt=1;attempt<=3;attempt++){
  const result=await supabase.storage.from(bucket).upload(path,file,{upsert:false,contentType:contentType||file.type||"application/octet-stream"});
  if(!result.error)return result;
  lastError=result.error;
  if(attempt<3)await new Promise(resolve=>setTimeout(resolve,700*attempt));
 }
 throw lastError;
}

$("bulkUploadBtn").onclick=async()=>{
 if(!supabase)return setBulkSummary("No se pudo conectar con Supabase.");
 if(!adminVerified)return setBulkSummary("Primero verifica la sesión de administrador.");

 const batch=selectedBatch();
 if(!batch.length)return setBulkSummary("Selecciona canciones o una carpeta primero.");

 const valid=batch.filter(x=>x.file.type.startsWith("audio/")||/\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(x.file.name));
 const rejected=batch.length-valid.length;

 if(!valid.length)return setBulkSummary("No encontramos archivos de audio compatibles.");

 const tooLarge=valid.filter(x=>x.file.size>100*1024*1024);
 if(tooLarge.length)return setBulkSummary(`Hay ${tooLarge.length} archivo(s) que superan 100 MB. Quita esos archivos y vuelve a intentarlo.`);

 const userResult=await supabase.auth.getUser();
 const user=userResult.data.user;
 if(userResult.error||!user)return setBulkSummary("Tu sesión venció. Cierra sesión y vuelve a entrar.");

 await prepareBulkMetadata();
 const albumTyped=$("bulkAlbum").value.trim();
 const cover=$("bulkCover").files[0]||null;

 // Comprobar canciones duplicadas
 const normalize=value=>String(value||"")
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g,"")
  .trim()
  .toLowerCase()
  .replace(/\s+/g," ");

 const {data:existingSongs,error:checkError}=await supabase
  .from("songs")
  .select("title,artist")
  .eq("is_published",true);

 if(checkError){
  return setBulkSummary("No se pudieron comprobar los duplicados: "+checkError.message);
 }

 const seen=new Set(
  (existingSongs||[]).map(song=>
   normalize(song.title)+"|"+normalize(song.artist)
  )
 );

 const toUpload=[];
 let duplicates=0;

 for(const item of valid){
  const metadata=metadataForItem(item);
  const key=normalize(metadata.title)+"|"+normalize(metadata.artist||"Artista desconocido");

  if(seen.has(key)){
   duplicates++;
   continue;
  }

  seen.add(key);
  toUpload.push({...item,metadata});
 }

 if(!toUpload.length){
  return setBulkSummary(`No se subió nada: las ${duplicates} canción(es) seleccionadas ya existen.`);
 }

 $("bulkUploadBtn").disabled=true;
 $("bulkUploadBtn").textContent="Subiendo canciones…";

 drawQueue(toUpload);
 setProgress(0,toUpload.length);
 setBulkSummary(`Preparando ${toUpload.length} canción(es). ${duplicates} duplicada(s) omitidas.`);

 let coverUrl=null,coverPath=null;

 try{
  if(cover){
   coverPath=`${user.id}/${Date.now()}-${safeName(cover.name)}`;
   await uploadWithRetry("covers",coverPath,cover,cover.type||"image/jpeg");
   coverUrl=supabase.storage.from("covers").getPublicUrl(coverPath).data.publicUrl;
  }
 }catch(error){
  $("bulkUploadBtn").disabled=false;
  $("bulkUploadBtn").textContent="Subir selección completa ↑";
  return setBulkSummary("No se pudo subir la portada: "+(error.message||"error desconocido"));
 }

 let done=0,success=0,failed=0;

 for(let i=0;i<toUpload.length;i++){
  const item=toUpload[i],file=item.file;
  updateQueue(i,"Subiendo audio…","working");

  try{
   const metadata=item.metadata||metadataForItem(item);
   const album=metadata.album||albumTyped||null;

   const evogbResult=await uploadAudioDirectToEvogb(file);
   const audioUrl=evogbResult.audio_url;
   const audioPath=evogbResult.audio_path;

   updateQueue(i,"Guardando información…","working");

   const {error}=await supabase.from("songs").insert({
    title:metadata.title,
    artist:metadata.artist||"Artista desconocido",
    album,
    audio_url:audioUrl,
    audio_path:audioPath,
    cover_url:coverUrl,
    cover_path:coverPath,
    uploaded_by:user.id,
    is_published:true
   });

   if(error)throw error;

   success++;
   updateQueue(i,"Publicada ✓","done");

  }catch(error){
   failed++;
   updateQueue(i,error.message||"Error al subir","failed");
  }

  done++;
  setProgress(done,toUpload.length);
 }

 $("bulkUploadBtn").disabled=false;
 $("bulkUploadBtn").textContent="Subir selección completa ↑";

 if($("bulkFiles").files.length)$("bulkFiles").value="";
 if($("folderFiles").files.length)$("folderFiles").value="";
 $("bulkCover").value="";

 await loadTracks();

 setBulkSummary(
  `Proceso terminado: ${success} publicada(s), ${failed} con error, ${duplicates} duplicada(s) omitidas${rejected?`, ${rejected} archivo(s) ignorados`:""}.`
 );

 if(success)toast(`${success} canción(es) publicadas en NOVA MUSIC`);
};


function savePlaylists(){localStorage.setItem("nova_playlists",JSON.stringify(playlists));renderPlaylists()}
function renderPlaylists(){
 $("playlistGrid").innerHTML=playlists.length?playlists.map((p,i)=>`<div class="playlist-card"><div class="playlist-art">♫</div><div style="min-width:0"><b>${escapeHtml(p.name)}</b><small>${p.songIds.length} canciones</small></div><button data-remove-playlist="${i}" title="Eliminar">×</button></div>`).join(""):'<p class="muted-text">Todavía no tienes playlists. Crea una para guardar tus favoritas.</p>';
 document.querySelectorAll("[data-remove-playlist]").forEach(b=>b.onclick=()=>{playlists.splice(Number(b.dataset.removePlaylist),1);savePlaylists()});
}
$("createPlaylist").onclick=()=>{const name=$("playlistName").value.trim();if(!name)return toast("Escribe un nombre");playlists.push({name,songIds:[]});$("playlistName").value="";savePlaylists();closeModal("playlistModal");toast("Playlist creada")};
function addTrackToPlaylist(i){
 if(!playlists.length){toast("Primero crea una playlist");openModal("playlistModal");return}
 const choices=playlists.map((p,n)=>`${n+1}. ${p.name}`).join("\n");
 const answer=prompt("¿A qué playlist la agregamos?\n"+choices+"\nEscribe el número:");
 const n=Number(answer)-1;if(Number.isInteger(n)&&playlists[n]){if(!playlists[n].songIds.includes(tracks[i].id))playlists[n].songIds.push(tracks[i].id);savePlaylists();toast("Agregada a "+playlists[n].name)}
}
renderPlaylists();
lockMemberArea("Inicia sesión o solicita acceso para entrar a NOVA MUSIC.");
if(supabase){
 supabase.auth.onAuthStateChange((event,session)=>{
  showSession(session);
  // El refresco normal del token no debe volver a registrar el dispositivo
  // ni reiniciar la validación completa de acceso.
  if(event==="TOKEN_REFRESHED"){
   currentSession=session||null;
   return;
  }
  setTimeout(()=>{void checkMemberAccess(session);},0);
 });
}
// NOVA MUSIC: contador previo de canciones
let bulkPrecheckRequest=0;

async function updateBulkPrecheck(){
 const box=$("bulkPrecheck");
 if(!box)return;

 const request=++bulkPrecheckRequest;
 const batch=selectedBatch();

 if(!batch.length){
  box.textContent="Selecciona canciones para comprobar cuáles son nuevas.";
  return;
 }

 if(!supabase){
  box.textContent="No se pudo conectar con Supabase.";
  return;
 }

 const valid=batch.filter(x=>
  x.file.type.startsWith("audio/")||
  /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(x.file.name)
 );

 const rejected=batch.length-valid.length;
 const tooLarge=valid.filter(x=>x.file.size>100*1024*1024);
 const eligible=valid.filter(x=>x.file.size<=100*1024*1024);

 if(!eligible.length){
  box.textContent=`Canciones nuevas: 0 | Duplicadas: 0 | Archivos no compatibles: ${rejected} | Mayores de 100 MB: ${tooLarge.length}`;
  return;
 }

 box.textContent="Comprobando canciones existentes…";

 await prepareBulkMetadata();
 const normalizeNOVA=value=>String(value||"")
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g,"")
  .trim()
  .toLowerCase()
  .replace(/\s+/g," ");

 const {data,error}=await supabase
  .from("songs")
  .select("title,artist")
  .eq("is_published",true);

 if(request!==bulkPrecheckRequest)return;

 if(error){
  box.textContent="No se pudieron comprobar los duplicados: "+error.message;
  return;
 }

 const seen=new Set(
  (data||[]).map(song=>
   normalizeNOVA(song.title)+"|"+normalizeNOVA(song.artist)
  )
 );

 let duplicates=0;
 let newSongs=0;

 for(const item of eligible){
  const metadata=metadataForItem(item);
  const key=normalizeNOVA(metadata.title)+"|"+normalizeNOVA(metadata.artist||"Artista desconocido");

  if(seen.has(key)){
   duplicates++;
  }else{
   newSongs++;
   seen.add(key);
  }
 }

 box.textContent=
  `Canciones nuevas: ${newSongs} | Duplicadas: ${duplicates} | Archivos no compatibles: ${rejected} | Mayores de 100 MB: ${tooLarge.length}`;
}

$("bulkFiles").addEventListener("change",updateBulkPrecheck);
$("folderFiles").addEventListener("change",updateBulkPrecheck);
$("bulkArtist").addEventListener("change",()=>{void prepareBulkMetadata();void updateBulkPrecheck();});
$("bulkAlbum").addEventListener("change",()=>{void prepareBulkMetadata();void updateBulkPrecheck();});
/* NOVA MUSIC - Navegación activa automática */
const novaNavItems = document.querySelectorAll(".nova-bottom-nav .nav-item");

const novaSections = [
  {selector:".nova-hero", index:0},
  {selector:"#library", index:1},
  {selector:"#favoritesSection", index:2},
  {selector:".playlist-section:not(#favoritesSection)", index:3}
];
function novaSetActive(index){
  novaNavItems.forEach((item,i)=>{
    item.classList.toggle("active",i===index);
  });
}

const novaObserver = new IntersectionObserver(entries=>{
  const visible = entries
    .filter(entry=>entry.isIntersecting)
    .sort((a,b)=>a.boundingClientRect.top-b.boundingClientRect.top);

  if(visible.length){
    const index = novaSections.findIndex(
      section=>document.querySelector(section.selector)===visible[0].target
    );

    if(index!==-1) novaSetActive(novaSections[index].index);
  }
},{
  rootMargin:"-15% 0px -65% 0px",
  threshold:0
});

novaSections.forEach(section=>{
  const element=document.querySelector(section.selector);
  if(element) novaObserver.observe(element);
});

novaNavItems.forEach((item,index)=>{
  item.addEventListener("click",event=>{
    event.preventDefault();

    const href=item.getAttribute("href")||"#";
    const target=href==="#"?null:document.querySelector(href);
    novaSetActive(index);

    if(href==="#"||!target){
      history.replaceState(null,"",window.location.pathname+window.location.search);
      window.scrollTo({
        top:0,
        behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"
      });
      return;
    }

    // Evita que Safari iOS trate el fragmento (#favoritesSection) como
    // una navegación propia y provoque saltos o restauraciones de scroll.
    // La navegación se controla únicamente mediante desplazamiento interno.
    history.replaceState(null,"",window.location.pathname+window.location.search);
    const topbar=document.querySelector(".topbar");
    const offset=(topbar?.getBoundingClientRect().height||0)+12;
    const top=Math.max(0,window.scrollY+target.getBoundingClientRect().top-offset);

    // El desplazamiento instantáneo es más estable en Safari móvil;
    // evita que el observador cambie de sección durante una animación.
    window.scrollTo({top,behavior:"auto"});
  });
});
/* NOVA MUSIC - Sincronización del reproductor expandido */

function cycleSleepTimer(){
 const button=$("sleepTimerBtn");if(!button)return;
 const options=[15,30,45,60];
 if(sleepTimerTimeout){clearTimeout(sleepTimerTimeout);sleepTimerTimeout=null;}
 if(sleepTimerMinutes===0)sleepTimerMinutes=15;
 else if(sleepTimerMinutes===60)sleepTimerMinutes=0;
 else sleepTimerMinutes=options[options.indexOf(sleepTimerMinutes)+1]||0;
 if(!sleepTimerMinutes){button.textContent="⏱ Temporizador apagado";toast("Temporizador desactivado");return;}
 button.textContent="⏱ "+sleepTimerMinutes+" min";
 const selected=sleepTimerMinutes;
 sleepTimerTimeout=setTimeout(()=>{
  audio.pause();
  standbyAudio.pause();
  $("playBtn").textContent="▶";
  button.textContent="⏱ Temporizador apagado";
  sleepTimerMinutes=0;sleepTimerTimeout=null;
  toast("Temporizador: reproducción pausada");
 },selected*60*1000);
 toast("La música se pausará en "+selected+" minutos");
}
$("sleepTimerBtn").addEventListener("click",cycleSleepTimer);
for(const element of [audio,standbyAudio]){
 element.addEventListener("play",event=>{if(event.currentTarget===audio)$("novaVisualizer")?.classList.add("is-playing");});
 element.addEventListener("pause",event=>{if(event.currentTarget===audio)$("novaVisualizer")?.classList.remove("is-playing");});
}

function updateFullPlayer(){
  $("fullTitle").textContent=$("nowTitle").textContent;
  $("fullArtist").textContent=$("nowArtist").textContent;

  const cover=$("nowCover").style.backgroundImage;

  $("fullCover").style.backgroundImage=cover;
  $("fullCover").textContent=cover?"":"♫";
}

$("nowTitle").parentElement.onclick=()=>{
  $("fullPlayer").classList.remove("hidden");
  updateFullPlayer();
};

$("closeFullPlayer").onclick=()=>{
  $("fullPlayer").classList.add("hidden");
};

$("fullPlay").onclick=()=>{
  $("playBtn").click();
};

$("fullPrev").onclick=()=>{
  $("prevBtn").click();
};

$("fullNext").onclick=()=>{
  $("nextBtn").click();
};

$("fullShuffle").onclick=()=>{
  $("shuffleBtn").click();
};

$("fullRepeat").onclick=()=>{
  $("repeatBtn").click();
};

$("fullSeek").oninput=()=>{
  if(crossfadeActive)cancelCrossfade();
  if(audio.duration){
    audio.currentTime=Number($("fullSeek").value)/100*audio.duration;
  }
};

for(const element of [audio,standbyAudio]){
 element.addEventListener("timeupdate",event=>{
  if(event.currentTarget!==audio)return;
  $("fullSeek").value=audio.duration?audio.currentTime/audio.duration*100:0;
  $("fullCurrentTime").textContent=time(audio.currentTime);
  $("fullDuration").textContent=time(audio.duration);
  $("fullPlay").textContent=audio.paused?"▶":"Ⅱ";
 });
}


// Menú desplegable principal: navegación rápida a todas las secciones.
(()=>{
 const toggle=$("novaMenuToggle"),panel=$("novaMenuPanel");
 if(!toggle||!panel)return;
 const close=()=>{panel.hidden=true;toggle.setAttribute("aria-expanded","false");toggle.setAttribute("aria-label","Abrir menú de navegación");};
 toggle.addEventListener("click",()=>{
  const opening=panel.hidden;
  panel.hidden=!opening;
  toggle.setAttribute("aria-expanded",String(opening));
  toggle.setAttribute("aria-label",opening?"Cerrar menú de navegación":"Abrir menú de navegación");
 });
 panel.querySelectorAll("a").forEach(link=>link.addEventListener("click",event=>{
  const selector=link.getAttribute("href");
  const target=selector?document.querySelector(selector):null;
  if(!target)return;
  event.preventDefault();
  close();
  if(history.replaceState)history.replaceState(null,"",selector);

  // Espera a que el menú se cierre y el navegador estabilice el layout
  // antes de calcular la posición final de la sección.
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
   target.scrollIntoView({
    behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth",
    block:"start"
   });
  }));
 }));
 document.addEventListener("click",event=>{if(!panel.hidden&&!panel.contains(event.target)&&!toggle.contains(event.target))close();});
 document.addEventListener("keydown",event=>{if(event.key==="Escape")close();});
})();


// NOVA MUSIC 3.0 — Charts, follows, lyrics and equalizer.
let novaChartPeriod="7",novaCurrentLyrics=[],novaAudioContext=null,novaAudioGraph=null;
async function loadNovaCharts(){
 const songs=$("novaPublicSongCharts"),artists=$("novaPublicArtistCharts");
 if(!songs||!artists||!supabase)return;
 songs.innerHTML='<p class="muted-text">Cargando rankings…</p>';
 artists.innerHTML='<p class="muted-text">Cargando artistas…</p>';
 const {data,error}=await supabase.from("nova_public_charts").select("song_id,title,artist,album,plays_all_time,plays_7d,plays_30d").order(novaChartPeriod==="7"?"plays_7d":novaChartPeriod==="30"?"plays_30d":"plays_all_time",{ascending:false}).limit(10);
 if(error){songs.innerHTML='<p class="muted-text">No se pudieron cargar los rankings. Comprueba la migración NOVA 3.0 de Supabase.</p>';artists.innerHTML="";return;}
 const rows=data||[],field=novaChartPeriod==="7"?"plays_7d":novaChartPeriod==="30"?"plays_30d":"plays_all_time";
 novaPopularityMap=new Map(rows.map(x=>[x.song_id,Number(x.plays_all_time)||0]));
 renderNovaDiscover();
 const ranked=rows.filter(x=>Number(x[field])>0);
 songs.innerHTML=ranked.length?ranked.map((x,i)=>'<div class="nova-v3-rank"><b>'+String(i+1).padStart(2,"0")+'</b><span><strong>'+escapeHtml(x.title)+'</strong><small>'+escapeHtml(x.artist||"Artista desconocido")+'</small></span><em>'+Number(x[field]).toLocaleString("es-MX")+'</em></div>').join(""):'<p class="muted-text">Todavía no hay reproducciones registradas.</p>';
 const map=new Map();ranked.forEach(x=>{const name=(x.artist||"").trim();if(!name)return;const key=name.toLowerCase(),v=map.get(key)||{name,plays:0};v.plays+=Number(x[field])||0;map.set(key,v);});
 const top=[...map.values()].sort((a,b)=>b.plays-a.plays).slice(0,10);
 artists.innerHTML=top.length?top.map((x,i)=>'<div class="nova-v3-rank"><b>'+String(i+1).padStart(2,"0")+'</b><span><strong>'+escapeHtml(x.name)+'</strong><small>Artista</small></span><em>'+x.plays.toLocaleString("es-MX")+'</em></div>').join(""):'<p class="muted-text">Todavía no hay artistas con reproducciones.</p>';
}
async function loadNovaFollows(){
 const box=$("novaFollowingList");if(!box||!supabase)return;
 if(!currentSession||!memberApproved){box.innerHTML='<p class="muted-text">Inicia sesión para consultar tus artistas seguidos.</p>';return;}
 const {data,error}=await supabase.from("nova_artist_follows").select("artist_name,created_at").order("created_at",{ascending:false});
 if(error){box.innerHTML='<p class="muted-text">No se pudieron cargar tus artistas. Comprueba la migración NOVA 3.0.</p>';return;}
 box.innerHTML=data?.length?data.map(x=>'<button class="nova-follow-chip" data-open-follow="'+escapeAttr(x.artist_name)+'">'+escapeHtml(x.artist_name)+' <span>↗</span></button>').join(""):'<p class="muted-text">Todavía no sigues artistas. Abre un perfil y pulsa Seguir.</p>';
 box.querySelectorAll("[data-open-follow]").forEach(b=>b.onclick=()=>openArtistProfile(b.dataset.openFollow));
}
async function toggleNovaFollow(name,button){
 if(!currentSession||!memberApproved)return toast("Inicia sesión con una cuenta aprobada para seguir artistas.");
 const {data,error}=await supabase.from("nova_artist_follows").select("id").eq("user_id",currentSession.user.id).eq("artist_name",name).maybeSingle();
 if(error)return toast("No se pudo consultar el seguimiento. Comprueba la migración NOVA 3.0.");
 if(data){
  const result=await supabase.from("nova_artist_follows").delete().eq("id",data.id);
  if(result.error)return toast("No se pudo dejar de seguir al artista.");
  button.textContent="＋ Seguir artista";
 }else{
  const result=await supabase.from("nova_artist_follows").insert({user_id:currentSession.user.id,artist_name:name});
  if(result.error)return toast("No se pudo seguir al artista.");
  button.textContent="✓ Siguiendo";
 }
 void loadNovaFollows();
}
async function loadNovaArtistInsights(name,container){
 if(!container||!supabase)return;
 container.innerHTML='<p class="muted-text">Cargando estadísticas…</p>';
 const {data,error}=await supabase.from("nova_public_charts").select("title,plays_all_time,plays_7d,plays_30d").ilike("artist",name);
 if(error){container.innerHTML='<p class="muted-text">Estadísticas no disponibles.</p>';return;}
 const rows=data||[],total=rows.reduce((n,x)=>n+Number(x.plays_all_time||0),0),week=rows.reduce((n,x)=>n+Number(x.plays_7d||0),0);
 const badges=[];
 if(total>=1)badges.push("🎧 Primeras reproducciones");
 if(total>=100)badges.push("⚡ 100 reproducciones");
 if(total>=1000)badges.push("🔥 1,000 reproducciones");
 if(total>=10000)badges.push("🏆 10,000 reproducciones");
 container.innerHTML='<div class="nova-v3-artist-stats"><span><b>'+total.toLocaleString("es-MX")+'</b> reproducciones históricas</span><span><b>'+week.toLocaleString("es-MX")+'</b> últimos 7 días</span><span><b>'+rows.length+'</b> canciones</span></div><h4>Insignias</h4><div class="nova-v3-badges">'+(badges.length?badges.map(x=>'<span>'+x+'</span>').join(""):'<small class="muted-text">Las insignias aparecerán al alcanzar hitos de reproducciones.</small>')+'</div>';
}
async function loadNovaLyrics(songId){
 const panel=$("novaLyricsPanel");if(!panel)return;
 novaCurrentLyrics=[];
 if(!songId){panel.innerHTML='<p class="muted-text">Selecciona una canción.</p>';return;}
 const {data,error}=await supabase.from("nova_song_lyrics").select("lyrics").eq("song_id",songId).maybeSingle();
 if(error){panel.innerHTML='<p class="muted-text">Letras no disponibles. Comprueba la migración NOVA 3.0.</p>';return;}
 const raw=data?.lyrics||"";
 novaCurrentLyrics=raw.split("\n").map(line=>{const m=line.match(/^\[(\d{1,2}):(\d{2}(?:\.\d+)?)\]\s*(.*)$/);return m?{time:Number(m[1])*60+Number(m[2]),text:m[3]}:{time:null,text:line};});
 renderNovaLyrics();
}
function renderNovaLyrics(){
 const panel=$("novaLyricsPanel");if(!panel)return;
 const lines=novaCurrentLyrics.filter(x=>x.text.trim());
 panel.innerHTML=lines.length?lines.map((x,i)=>'<p data-lyric-line="'+i+'" class="'+(x.time===null?"nova-lyric-plain":"")+'">'+escapeHtml(x.text)+'</p>').join(""):'<p class="muted-text">Todavía no hay letras para esta canción.</p>';
}
function syncNovaLyrics(){
 if(!audio||!novaCurrentLyrics.length)return;
 const timed=novaCurrentLyrics.filter(x=>x.time!==null);if(!timed.length)return;
 let active=-1;timed.forEach((x,i)=>{if(x.time<=audio.currentTime)active=i;});
 const panel=$("novaLyricsPanel");if(!panel)return;
 const nodes=[...panel.querySelectorAll("[data-lyric-line]")],line=novaCurrentLyrics.filter(x=>x.text.trim());
 const lyric=line.filter(x=>x.time!==null)[active];
 nodes.forEach((node,i)=>node.classList.toggle("active",!!lyric&&line[i]===lyric));
 const current=nodes.find(node=>node.classList.contains("active"));if(current&&panel.dataset.activeLine!==String(active)){panel.dataset.activeLine=String(active);current.scrollIntoView({block:"nearest",behavior:"smooth"});}
}
async function saveNovaLyrics(songId){
 if(!adminVerified||!currentSession)return toast("Solo el administrador puede editar letras.");
 const value=prompt("Pega las letras. Para sincronizarlas usa [mm:ss] al inicio de cada línea.", novaCurrentLyrics.map(x=>(x.time===null?"":"["+Math.floor(x.time/60)+":"+String(Math.floor(x.time%60)).padStart(2,"0")+"] ")+x.text).join("\n"));
 if(value===null)return;
 const {error}=await supabase.from("nova_song_lyrics").upsert({song_id:songId,lyrics:value,updated_by:currentSession.user.id,updated_at:new Date().toISOString()},{onConflict:"song_id"});
 if(error)return toast("No se pudieron guardar las letras. Comprueba la migración NOVA 3.0.");
 await loadNovaLyrics(songId);toast("Letras guardadas.");
}
function setupNovaEqualizer(){
 if(novaAudioGraph||!window.AudioContext&&!window.webkitAudioContext)return;
 try{
  const Ctx=window.AudioContext||window.webkitAudioContext;
  novaAudioContext=new Ctx();
  const connect=element=>{
   element.crossOrigin="anonymous";
   const source=novaAudioContext.createMediaElementSource(element);
   const low=novaAudioContext.createBiquadFilter();low.type="lowshelf";low.frequency.value=250;
   const mid=novaAudioContext.createBiquadFilter();mid.type="peaking";mid.frequency.value=1000;mid.Q.value=.8;
   const high=novaAudioContext.createBiquadFilter();high.type="highshelf";high.frequency.value=4000;
   source.connect(low);low.connect(mid);mid.connect(high);high.connect(novaAudioContext.destination);
   return {low,mid,high};
  };
  novaAudioGraph={main:connect(audio),standby:connect(standbyAudio)};
  document.querySelectorAll("[data-eq-band]").forEach(input=>input.addEventListener("input",()=>{
   const key=input.dataset.eqBand,value=Number(input.value);
   Object.values(novaAudioGraph).forEach(graph=>graph[key].gain.value=value);
   const label=$("novaEqValue"+key);if(label)label.textContent=(value>0?"+":"")+value+" dB";
  }));
 }catch(error){novaAudioGraph=null;console.warn("NOVA EQ:",error);}
}
document.querySelectorAll("[data-chart-period]").forEach(button=>button.addEventListener("click",()=>{
 novaChartPeriod=button.dataset.chartPeriod;
 document.querySelectorAll("[data-chart-period]").forEach(b=>b.classList.toggle("active",b===button));
 void loadNovaCharts();
}));
$("novaEqToggle")?.addEventListener("click",()=>{
 const panel=$("novaEqPanel");if(!panel)return;
 panel.classList.toggle("hidden");
 setupNovaEqualizer();
 if(novaAudioContext?.state==="suspended")void novaAudioContext.resume();
});
$("novaLyricsToggle")?.addEventListener("click",()=>{
 const panel=$("novaLyricsWrap");if(!panel)return;
 panel.classList.toggle("hidden");
 if(activeTrackId)void loadNovaLyrics(activeTrackId);
});
$("novaLyricsEdit")?.addEventListener("click",()=>{if(activeTrackId)void saveNovaLyrics(activeTrackId);});
for(const element of [audio,standbyAudio])element.addEventListener("timeupdate",syncNovaLyrics);
void loadNovaCharts();
