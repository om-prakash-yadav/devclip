import { bindLegs, trot, walk } from "./gait.ts";

// The flex lane is the unused part of the bar. No overlay covers any action.
// Only the newest item's ID is observed, never the clipboard text.
export function animate(lane: HTMLElement, horizontal: boolean) {
  const bar = lane.closest<HTMLElement>(".fluent-bar") ?? lane.parentElement!;
  const dog = lane.querySelector<SVGSVGElement>(".p-dog")!;
  const setLegs = bindLegs(dog);
  let gait = walk, settleAt = 0;
  const plane = lane.querySelector<SVGSVGElement>(".p-plane")!;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const random = (low:number, high:number) => low + (high-low)*Math.random();
  let length=0, size=0, radius=0, center=0, x=0, speed=0, goal=0, face=-1;
  let frame=0, last=0, next=0, pointer=NaN, stride=0, lastCopy=-Infinity;
  let mode="alert", flight=0, from=0, landing=0, arrival=0, lastPat=-Infinity;
  let queued=0;
  const limit=(v:number)=>Math.max(radius,Math.min(length-radius,v));
  function pose(name:string, until:number){
    lane.dataset.mode=mode=name;
    next=until;
  }
  function place(element:SVGSVGElement, along:number, up:number, angle:number){
    const a=horizontal?along:lane.clientWidth/2;
    const b=horizontal?lane.clientHeight-size/2:along;
    element.style.transform="translate3d("+a+"px,"+(b-up)+"px,0) translate(-50%,-50%) rotate("+angle+"deg)";
  }
  function reset(){
    cancelAnimationFrame(frame);
    const w=lane.clientWidth, h=lane.clientHeight;
    length=horizontal?w:h;
    size=Math.min(112,horizontal?h:w/1.36);
    radius=size*(horizontal ? .7 : .55);
    center=length/2;
    const fits=length>radius*2+4 && size>=17;
    // A chip or toolbar resize can arrive after the plane has launched.
    // Recalculate its path once the new free space settles.
    if (document.hidden || reduced.matches) queued=0;
    else if (mode==="chase") queued=performance.now()+160;
    lane.style.visibility=fits?"visible":"hidden";
    plane.style.visibility="hidden";
    speed=0;last=0;pointer=NaN;
    goal=x=center;
    lane.dataset.moving="false";
    lane.style.setProperty("--dog",size+"px");
    lane.style.setProperty("--lift","0px");
    stride=0;settleAt=0;
    lane.style.setProperty("--nod","0px");
    lane.style.setProperty("--flop","0deg");
    setLegs(0,walk,0,0,0);
    pose("alert",performance.now()+2400);
    place(dog,x,0,0);
    if(fits && !reduced.matches && !document.hidden) frame=requestAnimationFrame(tick);
  }
  function fetchPlane(now:number, start:number){
    if(reduced.matches || document.hidden || length<=2*radius+4)return;
    from=start;
    landing=limit(start< center ? length*.8 : length*.2);
    flight=now;
    arrival=now+Math.max(820,Math.abs(x-landing)/(size*2.85)*1000+350);
    goal=landing;
    plane.style.visibility="visible";
    pose("chase",arrival);
  }
  function newest(){return bar.querySelector("[data-clip-id]")?.getAttribute("data-clip-id")}
  let clip=newest();
  const clips=new MutationObserver(()=>{
    const id=newest();
    if(id && id!==clip && !document.hidden && !reduced.matches){
      const now=performance.now();
      // The new chip can resize the available space during its entrance.
      if(now-lastCopy>2400){lastCopy=now;queued=now+380}
    }
    clip=id;
  });
  function pos(event: PointerEvent){
    const rect=lane.getBoundingClientRect();
    return horizontal?event.clientX-rect.left:event.clientY-rect.top;
  }
  function pat(now:number){
    if(now-lastPat<950)return;
    lastPat=now;goal=x;
    pose("happy",now+1500);
  }
  function move(e:PointerEvent){
    if(reduced.matches || document.hidden)return;
    pointer=pos(e);
    if(mode==="chase" || mode==="return" || mode==="happy")return;
    const now=performance.now();
    if(Math.abs(pointer-x)<radius*.72)pat(now);
    else{
      goal=limit(pointer-Math.sign(pointer-x)*size*.85);
      pose("curious",now+1700);
    }
  }
  function leave(){pointer=NaN}
  function press(e:PointerEvent){
    if(reduced.matches || (e.target as Element).closest("button, input, a, [role=slider]"))return;
    const at=pos(e);
    if(at<0 || at>length || mode==="chase" || mode==="return")return;
    if(Math.abs(at-x)<radius)pat(performance.now());
    else fetchPlane(performance.now(),at);
  }
  function tick(now:number){
    frame=requestAnimationFrame(tick);
    if(now-last<(mode==="nap"?100:Math.abs(speed)<1 && mode!=="chase"?40:10))return;
    const dt=Math.min(.045,(now-last)/1000);last=now;
    if(queued && now>=queued){
      if(now-queued<1300)fetchPlane(now,0);
      queued=0;
    }
    if(now>=next && mode!=="chase"){
      if(mode==="return" && Math.abs(goal-x)>1){next=now+80}
      else if(mode==="return"){goal=x;pose("happy",now+1500)}
      else if(mode==="nap" || mode==="happy" || mode==="curious"){
        goal=x;pose("alert",now+random(1600,3600));
      }else if(mode==="walk" || Math.random()<.38){
        goal=x;
        if(Math.random()<.42)pose("nap",now+random(9000,19000));
        else pose("sniff",now+random(1600,2800));
      }else{
        goal=limit(x<center?random(.6,.92)*length:random(.08,.4)*length);
        pose("walk",now+Math.abs(goal-x)/size*810+1100);
      }
    }
    const chasing=mode==="chase";
    const fast=chasing || mode==="return";
    const top=size*(chasing?2.95:fast?2.45:1.27);
    const desired=Math.max(-top,Math.min(top,(goal-x)*6));
    speed+=(desired-speed)*(1-Math.exp(-dt*12));
    const before=x;
    x=limit(x+speed*dt);
    if(Math.abs(goal-x)<.45 || (goal-before)*(goal-x)<=0){speed=0;x=goal}
    // Preserve cycle position when a copy interrupts a casual walk.
    const pace=fast?trot:walk;
    if(gait!==pace && (fast || Math.abs(speed)<size*1.5)){
      stride=stride/gait.length*pace.length;
      gait=pace;
    }
    stride=(stride+Math.abs(x-before)*100/size)%gait.length;
    const effort=Math.min(1,Math.abs(speed)/(size*.55));
    const target=Number.isFinite(pointer) && !chasing && mode!=="return"?pointer:goal;
    if(horizontal && Math.abs(speed)>size*.18)face=Math.sign(speed);
    else if(horizontal && Math.abs(target-x)>size*.38)face=Math.sign(target-x);
    let lift=0;
    if(chasing){
      const t=Math.min(1,(now-flight)/(arrival-flight));
      const p=from+(landing-from)*(1-(1-t)**2);
      const arc=Math.sin(Math.PI*t);
      place(plane,p,size*(.13+.22*arc),-20+35*t);
      lift=Math.sin(Math.PI*Math.max(0,(t-.72)/.28))*.055;
      if(t===1 && Math.abs(x-landing)<size*.24){
        plane.style.visibility="hidden";goal=center;
        pose("return",now+Math.abs(goal-x)/size*410+520);
      }
    }
    if(Math.abs(speed)>size*.12)settleAt=now+240;
    const moving=now<settleAt;
    if(lane.dataset.moving!==String(moving))lane.dataset.moving=String(moving);
    const beat=stride/gait.length*2*Math.PI;
    const bob=Math.cos(beat*2)*effort*(gait===trot?2.1:1.15);
    const pitch=Math.sin(beat)*effort*2.4;
    if(moving)setLegs(stride,gait,effort,bob,pitch);
    lane.style.setProperty("--dir",String(-face));
    lane.style.setProperty("--pitch",pitch+"deg");
    lane.style.setProperty("--lift",bob+"px");
    lane.style.setProperty("--nod",(bob*.65-pitch*.35)+"px");
    lane.style.setProperty("--flop",Math.sin(beat*2-.7)*11*effort+"deg");
    lane.style.setProperty("--gaze",horizontal?String(Math.max(-1.6,Math.min(1.6,(x-target)*face*.07)))+"px":"0px");
    place(dog,x,size*lift,0);
  }
  const resize=new ResizeObserver(reset);
  resize.observe(lane);
  clips.observe(bar,{subtree:true,childList:true,attributes:true,attributeFilter:["data-clip-id"]});
  bar.addEventListener("pointermove",move);
  bar.addEventListener("pointerleave",leave);
  bar.addEventListener("pointerdown",press,true);
  document.addEventListener("visibilitychange",reset);
  reduced.addEventListener("change",reset);
  reset();
  return ()=>{
    cancelAnimationFrame(frame);resize.disconnect();clips.disconnect();
    bar.removeEventListener("pointermove",move);
    bar.removeEventListener("pointerleave",leave);
    bar.removeEventListener("pointerdown",press,true);
    document.removeEventListener("visibilitychange",reset);
    reduced.removeEventListener("change",reset);
  };
}
