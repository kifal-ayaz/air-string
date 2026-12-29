// Hand identity, smoothing and pinch detection (no DOM, so it can be tested alone).
export const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,(a.z||0)-(b.z||0));
export const mid=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const median=a=>[...a].sort((x,y)=>x-y)[Math.floor(a.length/2)];
export const DEFAULT_PINCH={on:.32,off:.48};

// pts: screen pixels. world: MediaPipe 3D metres, which stays stable when the hand turns.
export function pinchRatio(pts,world){
 const flat=dist(pts[4],pts[8])/Math.max(dist(pts[0],pts[9]),dist(pts[5],pts[17])*1.4,1);
 if(!world)return flat;
 const deep=dist(world[4],world[8])/Math.max(dist(world[0],world[9]),.01);
 return deep*.7+flat*.3;
}

export function thresholdsFrom(closedSamples,openSamples){
 if(closedSamples.length<8||openSamples.length<8)return null;
 const closed=median(closedSamples),open=median(openSamples),gap=open-closed;
 if(gap<.2)return null;
 return {on:closed+gap*.3,off:closed+gap*.5};
}

export class HandTracker{
 constructor(){this.tracks=[];this.nextId=1;this.cfg={...DEFAULT_PINCH};}
 reset(){this.tracks=[];}
 // hands: [{pts,world}]. Each hand keeps its own state even if MediaPipe reorders them.
 update(hands,now,maxJump){
  this.tracks=this.tracks.filter(t=>now-t.seen<250);
  const pairs=[];
  hands.forEach((h,i)=>this.tracks.forEach(t=>{
   const gap=dist(h.pts[0],t.pts[0]);if(gap<maxJump)pairs.push({i,t,gap});
  }));
  const match=new Map(),used=new Set();
  pairs.sort((a,b)=>a.gap-b.gap).forEach(({i,t})=>{
   if(!match.has(i)&&!used.has(t)){match.set(i,t);used.add(t);}
  });
  return hands.map((h,i)=>{
   let t=match.get(i);
   if(!t){t={id:this.nextId++,pts:h.pts,ratios:[],pinch:false,since:null};this.tracks.push(t);}
   // Adaptive smoothing: steady when still, immediate when moving fast.
   const size=Math.max(dist(h.pts[0],h.pts[9]),1);
   t.pts=h.pts.map((p,j)=>{
    const old=t.pts[j],a=clamp(dist(p,old)/(size*.15),.35,1);
    return {x:old.x+(p.x-old.x)*a,y:old.y+(p.y-old.y)*a};
   });
   t.seen=now;
   t.ratios.push(pinchRatio(h.pts,h.world));if(t.ratios.length>3)t.ratios.shift();
   t.ratio=median(t.ratios); // drops single-frame glitches
   const want=t.pinch?t.ratio<this.cfg.off:t.ratio<this.cfg.on;
   if(want===t.pinch)t.since=null;
   else if(t.since===null)t.since=now;
   else if(now-t.since>=(want?45:90)){t.pinch=want;t.since=null;}
   t.strength=clamp((this.cfg.off+.25-t.ratio)/(this.cfg.off+.25-this.cfg.on),0,1);
   t.point=mid(t.pts[4],t.pts[8]);
   return t;
  });
 }
}
