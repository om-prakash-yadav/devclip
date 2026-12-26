// Local SVG coordinates: 100 units per dog height, travel toward -X.
// The hind paw lands first, then the forepaw on the same side.
// At a trot the opposing diagonal pairs move together.
export const walk = { length: 56, stance: .62, offsets: [.25, .5, .75, 0], clearance: 9 };
export const trot = { length: 80, stance: .51, offsets: [0, .5, .5, 0], clearance: 13 };

export function pawStep(distance: number, index: number, gait: typeof walk) {
  const phase = (distance / gait.length + gait.offsets[index]) % 1;
  const half = gait.stance * gait.length / 2;
  // A planted paw moves backwards relative to the body at exactly ground speed.
  if (phase <= gait.stance) return { x: phase * gait.length - half, lift: 0, roll: 0 };
  const t = (phase - gait.stance) / (1 - gait.stance);
  const arc = Math.sin(Math.PI * t);
  // Match velocity at toe-off and touchdown. Curl the toes early in recovery.
  const x = half + (phase - gait.stance - t*t*(3-2*t)) * gait.length;
  return { x, lift: gait.clearance * arc*arc, roll: -24 * Math.sin(2*Math.PI*t)*arc };
}

// Solve a bent two-link limb between the shoulder/hip and the planted paw.
// Fore elbows point back and hind knees point forward, with a separate hock.
export function legPath(rear: boolean, foot: number, height: number, bob: number) {
  const dx = foot + (rear ? 4 : 0);
  const dy = height - bob - (rear ? 8 : 0);
  const length = Math.hypot(dx, dy);
  const bend = (rear ? -1 : 1) * Math.sqrt(Math.max(0, (rear ? 19 : 21)**2 - length*length/4));
  const jx = dx/2 + bend * dy/length;
  const jy = bob + dy/2 - bend * dx/length;
  return {
    upper: "M0 " + bob + "L" + jx + " " + jy,
    lower: "M" + jx + " " + jy + (rear ? "L" + dx + " " + (height-8) : "") + "L" + foot + " " + height,
  };
}

export function bindLegs(dog: SVGSVGElement) {
  const parts = Array.from(dog.querySelectorAll(".p-leg"), leg => ({
    upper:leg.querySelector(".upper")!, lower:leg.querySelector(".lower")!, paw:leg.querySelector(".paw")!
  }));
  return (distance:number, gait:typeof walk, effort:number, bob:number, pitch:number) => {
    parts.forEach(({upper,lower,paw},i) => {
      const rear = i%2 === 1;
      const step = pawStep(distance,i,gait);
      const foot = step.x*effort + (rear ? 1 : -2);
      const height = 35 - step.lift*effort;
      const paths = legPath(rear, foot, height, bob+(rear ? pitch : -pitch)*.38);
      upper.setAttribute("d", paths.upper);
      lower.setAttribute("d", paths.lower);
      paw.setAttribute("transform","translate("+foot+" "+height+") rotate("+step.roll*effort+") scale(.76)");
    });
  };
}
