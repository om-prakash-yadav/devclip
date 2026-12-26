import test from "node:test";
import assert from "node:assert/strict";
import { animate } from "../src/components/bar/puppyMotion.ts";

test("Rover stays clear of controls, fetches after a clip resize and respects reduced motion", () => {
  let frame, onClip, resize, clip="1", now=performance.now();
  Object.defineProperty(globalThis, "performance", { configurable: true, value: { now: () => now } });
  const events=new Map(), media=new EventTarget();
  const style=()=>({setProperty(name,value){this[name]=value}});
  const dog={style:style(),querySelectorAll:()=>[]}, plane={style:style()};
  const bar={querySelector:()=>({getAttribute:()=>clip}),
    addEventListener:(name,fn)=>events.set(name,fn),
    removeEventListener:name=>events.delete(name)};
  const lane={closest:()=>bar, style:style(),dataset:{},clientWidth:540,clientHeight:40,
    getBoundingClientRect:()=>({left:100,top:0}), querySelector:s=>s===".p-dog"?dog:plane};
  Object.assign(globalThis,{
    document:new EventTarget(),matchMedia:()=>media,
    requestAnimationFrame:fn=>{frame=fn;return 1},cancelAnimationFrame:()=>{frame=null},
    ResizeObserver:class {constructor(fn){resize=fn}observe(){} disconnect(){}},
    MutationObserver:class {constructor(fn){onClip=fn}observe(){}disconnect(){}}
  });
  const step=()=>frame(now+=20);
  const stop=animate(lane,true);
  events.get("pointerdown")({clientX:110,target:{closest:()=>true}});
  assert.equal(lane.dataset.mode,"alert");
  events.get("pointermove")({clientX:370});
  assert.equal(lane.dataset.mode,"happy");
  clip="2"; onClip();lane.clientWidth=480;resize();
  const seen=new Set();
  for(let i=0;i<260;i++){step();seen.add(lane.dataset.mode)}
  assert.ok(seen.has("chase") && seen.has("return") && seen.has("happy"));
  assert.equal(plane.style.visibility,"hidden");
  events.get("pointerdown")({clientX:140,target:{closest:()=>null}});
  assert.equal(lane.dataset.mode,"chase");
  lane.clientWidth=410;resize();
  for(let i=0;i<16;i++)step();
  assert.equal(lane.dataset.mode,"chase");
  lane.clientWidth=15;resize();
  assert.equal(lane.style.visibility,"hidden");
  assert.equal(frame,null);
  lane.clientWidth=400;resize();
  media.matches=true;media.dispatchEvent(new Event("change"));
  assert.equal(frame,null);
  stop();
  assert.equal(events.size,0);
});

import { walk, trot, pawStep, legPath } from "../src/components/bar/gait.ts";

for (const gait of [walk,trot]) {
  test((gait===walk?"walk":"trot")+" plants feet without sliding and lifts toes on recovery",()=>{
    for(let i=0;i<4;i++){
      let planted,highest=0;
      for(let step=0;step<=200;step++){
        const distance=gait.length*step/200;
        const {x,lift}=pawStep(distance,i,gait);
        const joint=legPath(i%2===1,x,35-lift,0);
        assert.doesNotMatch(joint.upper+joint.lower,/NaN|Infinity/);
        if(lift===0 && planted!==undefined)assert.ok(Math.abs(x-distance-planted)<1e-6);
        planted=lift===0?x-distance:undefined;
        highest=Math.max(highest,lift);
      }
      assert.ok(highest>8);
    }
  });
}
test("walking uses four separate footfalls, trotting uses diagonal pairs",()=>{
  assert.equal(new Set(walk.offsets).size,4);
  assert.equal(trot.offsets[0],trot.offsets[3]);
  assert.equal(trot.offsets[1],trot.offsets[2]);
  assert.notEqual(trot.offsets[0],trot.offsets[1]);
});
