import { useEffect, useRef } from "react";
import { Animation, ANIMATION_FPS, WALK_SPEED, actions } from "../../vendor/murphy/animation";
import { States } from "../../vendor/murphy/dog";

const assets = import.meta.glob<string>("../../vendor/murphy/*.png", {
  eager: true, query: "?url", import: "default",
});
const frame = (action: string, i: number) => assets["../../vendor/murphy/" + action + "-" + (i+1) + ".png"];

export function Murphy({ horizontal }: {horizontal:boolean}) {
  const lane = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const track = lane.current!;
    const bar = track.closest<HTMLElement>(".fluent-bar")!;
    const sprite = track.querySelector("img")!;
    const dog = new Animation();
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    // Decode the original transparent PNGs locally, only when Murphy is enabled.
    const frames = actions.flatMap(action => Array.from({length:4},(_,i)=>{
      const img = new Image();
      img.src = frame(action,i);
      return img;
    }));
    let size=0, end=0, x=0, last=0, request=0, previous="", target:number|undefined;
    const clamp = (value:number) => Math.max(0,Math.min(end,value));
    function paint() {
      const url = frame(dog.action,dog.frameIndex);
      if(previous!==url){sprite.src=url;previous=url}
      const offset = horizontal ? x+"px,0" : "0,"+x+"px";
      sprite.style.transform = "translate3d("+offset+",0) scaleX("+dog.direction+")";
    }
    function play() {
      target=undefined;
      dog.state=States.idleWithBall;
      dog.start("play",8/ANIMATION_FPS);
    }
    function tick(now:number) {
      const elapsed = last ? Math.min(.1,(now-last)/1000) : 0;
      last=now;
      dog.advance(elapsed);
      if(dog.action==="walk") {
        const step = WALK_SPEED * dog.rate * elapsed;
        if(target!==undefined && Math.abs(target-x)<=step) {
          x=target;
          play();
        } else {
          x=clamp(x+dog.direction*step);
          if(x<=0 || x>=end) {
            dog.direction=x<=0?1:-1;
            dog.state=x<=0?States.walkLeft:States.walkRight;
            dog.start("lick",8/ANIMATION_FPS);
            target=undefined;
          }
        }
      }
      paint();
      request=requestAnimationFrame(tick);
    }
    function layout() {
      cancelAnimationFrame(request);
      const {clientWidth:w,clientHeight:h}=track;
      size=Math.min(112,horizontal?h:w);
      const oldEnd=end;
      end=(horizontal?w:h)-size;
      const fits=size>=20 && end>8;
      track.style.visibility=fits?"visible":"hidden";
      sprite.style.width=sprite.style.height=size+"px";
      x=clamp(oldEnd>0?x*end/oldEnd:end/2);
      if(target!==undefined)target=clamp(target);
      last=0;
      if(reduced.matches) {
        target=undefined;
        dog.state=States.sitIdle;
        dog.start("idle");
      }
      paint();
      if(fits && !reduced.matches && !document.hidden) request=requestAnimationFrame(tick);
    }
    const newest=()=>bar.querySelector("[data-clip-id]")?.getAttribute("data-clip-id");
    let clip=newest(), lastReaction=-Infinity;
    const observer=new MutationObserver(()=>{
      const id=newest(),now=performance.now();
      if(id && id!==clip && now-lastReaction>2000 && !document.hidden && !reduced.matches){
        lastReaction=now;
        play();
      }
      clip=id;
    });
    function call(e:PointerEvent) {
      if(e.button!==0 || !e.isPrimary || reduced.matches || end<=8 ||
        (e.target as Element).closest("button,a,input,[role=slider]"))return;
      const r=track.getBoundingClientRect();
      if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom)return;
      target=clamp((horizontal?e.clientX-r.left:e.clientY-r.top)-size/2);
      if(Math.abs(target-x)<size*.45){play();return}
      dog.direction=target>x?1:-1;
      dog.state=dog.direction===1?States.walkRight:States.walkLeft;
      dog.start("walk",Infinity);
      dog.rate=1.5;
    }
    const resize=new ResizeObserver(layout);
    resize.observe(track);
    observer.observe(bar,{childList:true,subtree:true,attributes:true,attributeFilter:["data-clip-id"]});
    bar.addEventListener("pointerdown",call);
    document.addEventListener("visibilitychange",layout);
    reduced.addEventListener("change",layout);
    layout();
    return ()=>{
      cancelAnimationFrame(request);
      frames.length=0;
      observer.disconnect();
      resize.disconnect();
      bar.removeEventListener("pointerdown",call);
      document.removeEventListener("visibilitychange",layout);
      reduced.removeEventListener("change",layout);
    };
  },[horizontal]);
  return <span ref={lane} aria-hidden style={{position:"relative",overflow:"hidden",pointerEvents:"none",
    flex:"1 1 0", minWidth:0,minHeight:0,alignSelf:"stretch"}}>
    <img src={frame("idle",0)} alt="" draggable={false} style={{position:"absolute",bottom:horizontal?0:undefined,
      top:horizontal?undefined:0,left:0,maxWidth:"none",objectFit:"contain"}}/>
  </span>;
}
