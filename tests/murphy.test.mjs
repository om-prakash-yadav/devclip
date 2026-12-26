import { test } from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {Animation,actions,ANIMATION_FPS} from "../src/vendor/murphy/animation.ts";
import {States} from "../src/vendor/murphy/dog.ts";

test("all Murphy actions have four locally bundled PNG frames",()=>{
  for(const action of actions) for(let i=1;i<=4;i++){
    const png=readFileSync(new URL("../src/vendor/murphy/"+action+"-"+i+".png",import.meta.url));
    assert.equal(png.subarray(1,4).toString(),"PNG");
    assert.equal(png.readUInt32BE(16),96);
    assert.equal(png.readUInt32BE(20),96);
  }
});
test("Murphy plays the original numbered frames at six fps and loops",()=>{
  const pet=new Animation();
  pet.start("walk");
  for(const i of [1,2,3,0]){
    pet.advance(1/ANIMATION_FPS);
    assert.equal(pet.frameIndex,i);
  }
});
test("the upstream dog graph selects legal actions, including fetch and rest",()=>{
  const pet=new Animation();
  for(const entry of pet.sequence.sequenceStates){
    pet.state=entry.state;
    pet.next();
    assert.ok(entry.possibleNextStates.some(state=>state===pet.state));
    assert.ok(actions.includes(pet.action));
  }
  pet.state=States.chase;
  pet.next();
  assert.equal(pet.action,"play");
  pet.advance(2);
  assert.equal(pet.action,"walk");
});
