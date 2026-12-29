import { FilesetResolver, HandLandmarker } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
import * as Tone from "https://cdn.jsdelivr.net/npm/tone@15.1.22/+esm";

const $=s=>document.querySelector(s);
const video=$("#video"),canvas=$("#canvas"),ctx=canvas.getContext("2d");
const startBtn=$("#start"),stopBtn=$("#stop"),empty=$("#empty");
const statusDot=$("#statusDot"),statusText=$("#statusText"),handsLabel=$("#handsLabel");
const hint=$("#hint"),stringCount=$("#stringCount"),sensitivity=$("#sensitivity"),volume=$("#volume"),toneSelect=$("#tone");
const sensitivityValue=$("#sensitivityValue"),volumeValue=$("#volumeValue");

import { HandTracker, thresholdsFrom } from "./gesture.js";

let landmarker,stream,raf,lastTime=-1,master,voice,reverb,audioReady=false;
let strings=[],nextId=1,dragging=null,lastPluck=new Map();
let prevTips=new Map(),preview=null,calib=null,armed=true,deleteMode=false,deleteHover=null,deleteSince=0;
const tracker=new HandTracker();
try{const saved=JSON.parse(localStorage.getItem("airstring-pinch"));if(saved?.on>0&&saved?.off>saved.on)tracker.cfg=saved;}catch{}

const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const d=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const distToSegment=(p,a,b)=>{
 const vx=b.x-a.x,vy=b.y-a.y,wx=p.x-a.x,wy=p.y-a.y;
 const c1=wx*vx+wy*vy,c2=vx*vx+vy*vy;
 const t=c2?clamp(c1/c2,0,1):0;
 const q={x:a.x+t*vx,y:a.y+t*vy};
 return {distance:d(p,q),t,point:q};
};
// Match the video exactly: object-fit:cover cropping plus the mirror.
const toScreen=p=>{
 const cw=canvas.clientWidth,ch=canvas.clientHeight,vw=video.videoWidth,vh=video.videoHeight;
 const k=Math.max(cw/vw,ch/vh);
 return {x:cw-(p.x*vw*k-(vw*k-cw)/2),y:p.y*vh*k-(vh*k-ch)/2};
};
async function initAudio(){
 if(audioReady)return;
 await Tone.start();
 master=new Tone.Gain(Number(volume.value)/100).toDestination();
 reverb=new Tone.Reverb({decay:1.8,preDelay:.012,wet:.2}).connect(master);
 voice=new Tone.PluckSynth({attackNoise:1.8,dampening:3400,resonance:.91}).connect(reverb);
 audioReady=true;
}
async function initHands(){
 hint.textContent="Loading hand tracking…";
 const vision=await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm");
 const options=delegate=>({
  baseOptions:{modelAssetPath:"https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",delegate},
  runningMode:"VIDEO",numHands:2,minHandDetectionConfidence:.6,minHandPresenceConfidence:.6,minTrackingConfidence:.6
 });
 try{landmarker=await HandLandmarker.createFromOptions(vision,options("GPU"));}
 catch{landmarker=await HandLandmarker.createFromOptions(vision,options("CPU"));}
}
async function start(){
 startBtn.disabled=true;startBtn.textContent="Starting…";
 try{
  await initAudio();if(!landmarker)await initHands();
  stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:"user",width:{ideal:1280},height:{ideal:720}}});
  video.srcObject=stream;await video.play();video.classList.add("visible");empty.classList.add("hidden");
  statusDot.classList.add("on");statusText.textContent="Camera on";stopBtn.disabled=false;
  startBtn.disabled=false;startBtn.innerHTML="Enable camera";resize();loop();
 }catch(e){
  console.error(e);startBtn.disabled=false;startBtn.innerHTML="Try again";
  const msg=e.name==="NotAllowedError"?"Camera permission denied. Allow camera access in Chrome.":!isSecureContext?"Camera needs HTTPS or localhost.":"Could not start camera or load tracking model. Check camera and internet.";
  hint.textContent=msg;alert(msg);
 }
}
function stop(){
 if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;video.srcObject=null;video.classList.remove("visible");
 cancelAnimationFrame(raf);ctx.clearRect(0,0,canvas.width,canvas.height);empty.classList.remove("hidden");
 statusDot.classList.remove("on");statusText.textContent="Camera off";handsLabel.textContent="0 hands";
 stopBtn.disabled=true;dragging=null;prevTips.clear();resetGestureState();
}
let size={w:0,h:0};
function resize(){
 const r=canvas.getBoundingClientRect(),ratio=Math.min(devicePixelRatio||1,2);
 if(size.w&&r.width)strings.forEach(st=>[st.a,st.b].forEach(p=>{p.x*=r.width/size.w;p.y*=r.height/size.h;}));
 size={w:r.width,h:r.height};
 canvas.width=Math.round(r.width*ratio);canvas.height=Math.round(r.height*ratio);ctx.setTransform(ratio,0,0,ratio,0,0);
}
function frequency(len){
 // Length-to-pitch map: shorter span is brighter/higher, longer span is lower.
 const t=clamp((len-.08)/.78,0,1);
 return 82.41*Math.pow(2,(1-t)*2.7);
}
function noteName(hz){
 const names=["C","C♯","D","D♯","E","F","F♯","G","G♯","A","A♯","B"];
 const m=Math.round(69+12*Math.log2(hz/440));return names[(m%12+12)%12]+(Math.floor(m/12)-1);
}
// Fine dust thrown off the string where it was touched.
let dust=[],dustTime=0;
function sprayDust(p,count,color){
 for(let i=0;i<count;i++){
  const angle=Math.random()*Math.PI*2,speed=20+Math.random()*90;
  dust.push({x:p.x,y:p.y,vx:Math.cos(angle)*speed,vy:Math.sin(angle)*speed-15,life:1,fade:.9+Math.random()*.9,r:.5+Math.random()*1.3,color});
 }
 if(dust.length>400)dust.splice(0,dust.length-400);
}
function drawDust(){
 const now=performance.now(),dt=Math.min((now-dustTime)/1000,.05);dustTime=now;
 ctx.save();ctx.globalCompositeOperation="lighter";
 dust=dust.filter(q=>(q.life-=q.fade*dt)>0);
 for(const q of dust){
  q.vx*=.95;q.vy=q.vy*.95+45*dt;q.x+=q.vx*dt;q.y+=q.vy*dt;
  ctx.globalAlpha=q.life*q.life;ctx.fillStyle=q.color;
  ctx.beginPath();ctx.arc(q.x,q.y,q.r,0,Math.PI*2);ctx.fill();
 }
 ctx.restore();
}
// Drag an endpoint here and let go to remove its string.
const binSpot=()=>({x:canvas.clientWidth/2,y:canvas.clientHeight-132});
const overBin=p=>d(p,binSpot())<46;
function drawBin(){
 if(!dragging)return;
 const {x,y}=binSpot(),hot=overBin(dragging.string[dragging.end]);
 ctx.save();
 ctx.beginPath();ctx.arc(x,y,hot?38:30,0,Math.PI*2);
 ctx.fillStyle=hot?"#ff6b7acc":"#080d18cc";ctx.fill();
 ctx.strokeStyle="#ff6b7a";ctx.lineWidth=2;ctx.stroke();
 ctx.strokeStyle="#fff";ctx.beginPath();
 ctx.moveTo(x-11,y-8);ctx.lineTo(x+11,y-8);
 ctx.moveTo(x-4,y-12);ctx.lineTo(x+4,y-12);
 ctx.moveTo(x-8,y-8);ctx.lineTo(x-6,y+11);ctx.lineTo(x+6,y+11);ctx.lineTo(x+8,y-8);
 ctx.stroke();ctx.restore();
}
function playString(s,velocity=.9,at){
 const now=performance.now(),last=lastPluck.get(s.id)||0;
 if(now-last<145)return;lastPluck.set(s.id,now);
 const len=d(s.a,s.b)/Math.max(canvas.clientWidth,canvas.clientHeight);
 const hz=frequency(len);
 if(audioReady){
  const tone=toneSelect.value;
  voice.dampening=tone==="bright"?5600:tone==="electric"?2200:3400;
  voice.resonance=tone==="electric"?.97:tone==="bright"?.88:.91;
  voice.triggerAttack(Tone.Frequency(hz,"hz"),undefined,clamp(velocity,.25,1));
 }
 s.energy=1;
 const spot=at?distToSegment(at,s.a,s.b).point:{x:(s.a.x+s.b.x)/2,y:(s.a.y+s.b.y)/2};
 sprayDust(spot,Math.round(8+velocity*10),"#bffcff");sprayDust(spot,5,"#ffd47a");s.lastNote=`${noteName(hz)} · ${Math.round(hz)} Hz`;
 hint.textContent=`String ${s.id} · ${s.lastNote}`;
}
function createString(p1,p2){
 if(d(p1,p2)<65)return;
 strings.push({id:nextId++,a:{...p1},b:{...p2},energy:0,born:performance.now(),lastNote:"—"});
 stringCount.textContent=`${strings.length} string${strings.length===1?"":"s"}`;
 hint.textContent=`String ${nextId-1} created — release your hands`;
}
function nearestEndpoint(p,maxDistance){
 let best=null,bestD=maxDistance;
 for(const s of strings){
  for(const end of ["a","b"]){
   const dist=d(p,s[end]);
   if(dist<bestD){bestD=dist;best={string:s,end};}
  }
 }
 return best;
}
function resetGestureState(){
 tracker.reset();preview=null;armed=true;calib=null;deleteHover=null;deleteSince=0;
}
function removeString(id){
 strings=strings.filter(s=>s.id!==id);
 lastPluck.delete(id);
 if(dragging?.string?.id===id)dragging=null;
 stringCount.textContent=`${strings.length} string${strings.length===1?"":"s"}`;
 hint.textContent=`String ${id} removed`;
}
function handleDeleteMode(hands,now){
 if(!deleteMode)return false;
 let candidate=null;
 for(let hi=0;hi<hands.length;hi++){
  const p=hands[hi].pts[8];
  for(const s of strings){
   const hit=distToSegment(p,s.a,s.b);
   if(hit.distance<Math.max(18,Math.min(canvas.clientWidth,canvas.clientHeight)*.035)){
    candidate={id:s.id,hand:hi};break;
   }
  }
  if(candidate)break;
 }
 if(!candidate){deleteHover=null;deleteSince=0;return true;}
 const key=`${candidate.id}-${candidate.hand}`;
 if(deleteHover!==key){deleteHover=key;deleteSince=now;hint.textContent=`Hold on string ${candidate.id} to remove…`;}
 else if(now-deleteSince>650){removeString(candidate.id);deleteHover=null;deleteSince=0;}
 return true;
}
function processGestures(hands){
 if(handleDeleteMode(hands,performance.now()))return;
 const pinched=hands.filter(h=>h.pinch);
 if(pinched.length===2){
  if(armed){
   // A first pinch near an endpoint may have nudged it: put it back.
   if(dragging){dragging.string[dragging.end]=dragging.origin;dragging=null;}
   preview={a:{...pinched[0].point},b:{...pinched[1].point}};
   hint.textContent="Stretch to length, then let go to place the string";
  }
  return;
 }
 if(preview){ // let go: place the string where it was last held
  createString(preview.a,preview.b);preview=null;armed=false;return;
 }
 if(!pinched.length){
  if(dragging&&overBin(dragging.string[dragging.end])){sprayDust(binSpot(),40,"#ff9aa5");removeString(dragging.string.id);}
  armed=true;dragging=null;return;
 }
 if(!armed)return; // wait for both hands to open after placing
 const h=pinched[0],p={...h.point};
 if(!dragging){
  const found=nearestEndpoint(p,Math.min(canvas.clientWidth,canvas.clientHeight)*.11);
  if(found){dragging={...found,hand:h.id,origin:{...found.string[found.end]}};hint.textContent=`Moving string ${found.string.id}`;}
 }
 if(dragging?.hand===h.id)dragging.string[dragging.end]=p;
}
// True when segment p-q crosses a-b, so fast swipes are not skipped.
function crosses(p,q,a,b){
 const side=(u,v,w)=>(v.x-u.x)*(w.y-u.y)-(v.y-u.y)*(w.x-u.x);
 return side(p,q,a)*side(p,q,b)<0&&side(a,b,p)*side(a,b,q)<0;
}
function detectPlucks(hands){
 if(deleteMode||preview){prevTips.clear();return;}
 const nowTips=new Map(),now=performance.now();
 const threshold=Math.max(9,Math.min(canvas.clientWidth,canvas.clientHeight)*(.008+Number(sensitivity.value)*.00018));
 hands.forEach(hand=>{
  if(hand.pinch)return; // a pinching hand is only moving things
  [8,12,16,20].forEach(id=>{
   const p=hand.pts[id],key=`${hand.id}-${id}`;
   nowTips.set(key,p);
   const previous=prevTips.get(key);if(!previous)return;
   const moved=d(p,previous);if(moved<3)return;
   for(const s of strings){
    if(now-s.born<500)continue;
    const entering=distToSegment(p,s.a,s.b).distance<threshold&&distToSegment(previous,s.a,s.b).distance>=threshold;
    if(entering||crosses(previous,p,s.a,s.b))playString(s,clamp(moved/30,.35,1),p);
   }
  });
 });
 prevTips=nowTips;
}
function drawSkeleton(hand){
 const chains=[[0,1,2,3,4],[0,5,6,7,8],[5,9,10,11,12],[9,13,14,15,16],[13,17,18,19,20],[0,17]];
 ctx.lineCap="round";ctx.lineJoin="round";
 chains.forEach(chain=>{
  ctx.beginPath();chain.forEach((id,i)=>{const p=hand[id];if(i===0)ctx.moveTo(p.x,p.y);else ctx.lineTo(p.x,p.y);});
  ctx.strokeStyle="#8beef088";ctx.lineWidth=2;ctx.shadowColor="#70e7ed";ctx.shadowBlur=7;ctx.stroke();ctx.shadowBlur=0;
 });
 hand.forEach((lm,i)=>{
  const p=lm,tip=[4,8,12,16,20].includes(i);
  ctx.beginPath();ctx.arc(p.x,p.y,tip?5.2:3.1,0,Math.PI*2);
  ctx.fillStyle=tip?"#c3a8ff":"#76eff2";ctx.shadowColor=tip?"#b49aff":"#70e7ed";ctx.shadowBlur=tip?13:7;ctx.fill();ctx.shadowBlur=0;
  if(tip){ctx.beginPath();ctx.arc(p.x,p.y,9,0,Math.PI*2);ctx.strokeStyle="#c4aaff88";ctx.lineWidth=1;ctx.stroke();}
 });
}
function drawStrings(){
 const w=canvas.clientWidth,h=canvas.clientHeight;
 strings.forEach(s=>{
  const dx=s.b.x-s.a.x,dy=s.b.y-s.a.y,len=Math.hypot(dx,dy),nx=-dy/(len||1),ny=dx/(len||1);
  const bend=s.energy*Math.min(32,len*.055),mx=(s.a.x+s.b.x)/2+nx*bend,my=(s.a.y+s.b.y)/2+ny*bend;
  ctx.save();ctx.lineCap="round";ctx.shadowColor="#70e7ed";ctx.shadowBlur=17+s.energy*22;
  ctx.strokeStyle="#70e7ed";ctx.lineWidth=2+s.energy*1.5;ctx.beginPath();ctx.moveTo(s.a.x,s.a.y);ctx.quadraticCurveTo(mx,my,s.b.x,s.b.y);ctx.stroke();
  ctx.shadowBlur=0;ctx.strokeStyle="#efffff";ctx.lineWidth=.8;ctx.beginPath();ctx.moveTo(s.a.x,s.a.y);ctx.lineTo(s.b.x,s.b.y);ctx.stroke();
  [s.a,s.b].forEach((p,i)=>{
   ctx.beginPath();ctx.arc(p.x,p.y,7+s.energy*2,0,Math.PI*2);ctx.fillStyle="#7fffc8";ctx.shadowColor="#7fffc8";ctx.shadowBlur=15;ctx.fill();ctx.shadowBlur=0;
   ctx.beginPath();ctx.arc(p.x,p.y,12,0,Math.PI*2);ctx.strokeStyle="#7fffc866";ctx.lineWidth=1;ctx.stroke();
  });
  const mid={x:(s.a.x+s.b.x)/2,y:(s.a.y+s.b.y)/2};
  ctx.font='10px "DM Mono"';ctx.fillStyle="#e5ffff";ctx.fillText(`#${s.id}`,mid.x+7,mid.y-9);
  ctx.restore();s.energy*=.84;
 });
}
function drawFrame(hands){
 ctx.clearRect(0,0,canvas.clientWidth,canvas.clientHeight);
 drawStrings();
 drawDust();
 drawBin();
 hands.forEach(h=>{drawSkeleton(h.pts);drawPinchMeter(h);});
 if(preview){
  ctx.save();ctx.setLineDash([8,7]);ctx.strokeStyle="#ffd47a";ctx.lineWidth=3;
  ctx.beginPath();ctx.moveTo(preview.a.x,preview.a.y);ctx.lineTo(preview.b.x,preview.b.y);ctx.stroke();ctx.restore();
 }
}
// Ring fills as the fingers close; solid gold means the pinch is detected.
function drawPinchMeter(h){
 const {x,y}=h.point;
 ctx.save();ctx.lineWidth=4;
 ctx.strokeStyle="#ffffff30";ctx.beginPath();ctx.arc(x,y,19,0,Math.PI*2);ctx.stroke();
 ctx.strokeStyle="#ffd47a";ctx.beginPath();ctx.arc(x,y,19,-Math.PI/2,-Math.PI/2+Math.PI*2*(h.pinch?1:h.strength*.95));ctx.stroke();
 if(h.pinch){ctx.fillStyle="#ffd47acc";ctx.beginPath();ctx.arc(x,y,13,0,Math.PI*2);ctx.fill();}
 ctx.restore();
}
// Calibration: learn this person's closed and open pinch, ~3 s each after 1.5 s to get ready.
function runCalibration(hands,now){
 const t=now-calib.start,closing=t<4500,inPhase=closing?t:t-4500;
 if(t<9000){
  hint.textContent=(closing?"Pinch thumb and index, hold":"Now open your fingers wide, hold")+(inPhase<1500?" (get ready)":"…");
  if(inPhase>1500)hands.forEach(h=>calib[closing?"closed":"open"].push(h.ratio));
  return;
 }
 const cfg=thresholdsFrom(calib.closed,calib.open);calib=null;
 if(!cfg){hint.textContent="Calibration failed. Keep your hand in view and try again.";return;}
 tracker.cfg=cfg;try{localStorage.setItem("airstring-pinch",JSON.stringify(cfg));}catch{}
 hint.textContent="Calibrated and saved. Pinch with both hands to make a string.";
}
function loop(){
 if(video.readyState>=2&&video.currentTime!==lastTime){
  lastTime=video.currentTime;
  const now=performance.now(),result=landmarker.detectForVideo(video,now);
  const raw=(result.landmarks||[]).map((lm,i)=>({pts:lm.map(toScreen),world:result.worldLandmarks?.[i]}));
  const hands=tracker.update(raw,now,Math.max(canvas.clientWidth,canvas.clientHeight)*.3);
  handsLabel.textContent=`${hands.length} hand${hands.length===1?"":"s"}`;
  if(calib){runCalibration(hands,now);prevTips.clear();}
  else if(hands.length){
   // Briefly losing one hand must not drop a string you are stretching.
   const lost=preview&&hands.length<2&&tracker.tracks.length>1;
   if(!lost){processGestures(hands);detectPlucks(hands);}
  }else if(!tracker.tracks.some(t=>now-t.seen<250)){preview=null;dragging=null;prevTips.clear();}
  drawFrame(hands);
 }
 raf=requestAnimationFrame(loop);
}
$("#calibrate").addEventListener("click",()=>{
 if(!stream){hint.textContent="Turn on the camera first, then calibrate.";return;}
 preview=null;dragging=null;calib={start:performance.now(),closed:[],open:[]};
});
const removeModeBtn=$("#removeMode");
removeModeBtn.addEventListener("click",()=>{
 deleteMode=!deleteMode;deleteHover=null;deleteSince=0;
 removeModeBtn.classList.toggle("active",deleteMode);
 removeModeBtn.textContent=deleteMode?"Done removing ✓":"Remove a string −";
 hint.textContent=deleteMode?"Move your index fingertip onto a string and hold to remove it.":"Removal mode off.";
});
$("#clear").addEventListener("click",()=>{
 strings=[];dust=[];nextId=1;dragging=null;preview=null;lastPluck.clear();stringCount.textContent="0 strings";
 hint.textContent="All strings cleared. Pinch with both hands to create a new one.";
});
sensitivity.addEventListener("input",()=>sensitivityValue.textContent=`${sensitivity.value}%`);
volume.addEventListener("input",()=>{volumeValue.textContent=`${volume.value}%`;if(master)master.gain.rampTo(Number(volume.value)/100,.08);});
startBtn.addEventListener("click",start);stopBtn.addEventListener("click",stop);
window.addEventListener("resize",resize);window.addEventListener("beforeunload",stop);
