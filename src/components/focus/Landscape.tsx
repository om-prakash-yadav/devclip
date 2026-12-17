import { memo } from "react";

const noise = (n: number) => (Math.sin(n * 127.3 + 32) * 43758.54 % 1 + 1) % 1;
const repeat = (n: number) => Array.from({ length: n }, (_, i) => i);

const Valley = memo(function Valley() {
  return <>
    <defs>
      <linearGradient id="sky" x2="0" y2="1">
        <stop stopColor="var(--sky)"/><stop offset=".52" stopColor="var(--horizon)"/><stop offset="1" stopColor="#ffd3a0"/>
      </linearGradient>
      <radialGradient id="sunlight"><stop stopColor="#ffe7a7" stopOpacity=".85"/><stop offset="1" stopColor="#ffdfa3" stopOpacity="0"/></radialGradient>
      <linearGradient id="lake" x2="0" y2="1"><stop stopColor="#fce1b1"/><stop offset=".6" stopColor="#81bfb3"/><stop offset="1" stopColor="#458e89"/></linearGradient>
      <linearGradient id="hill" x2=".2" y2="1"><stop stopColor="#93bf83"/><stop offset=".4" stopColor="#398674"/><stop offset="1" stopColor="#113e49"/></linearGradient>
      <linearGradient id="bark"><stop stopColor="#392f40"/><stop offset=".6" stopColor="#70413d"/><stop offset="1" stopColor="#c57d50"/></linearGradient>
      <path id="pine" d="M0 0l-11 2 6-8-4 1 6-9-4 2 5-10-3 2 5-15 5 15-3-2 5 10-4-2 6 9-4-1 6 8Z"/>
      <path id="petal" d="M0 0Q-9-9 0-12Q9-9 0 0"/>
      <g id="bloom">
        {repeat(5).map(i => <use key={i} href="#petal" transform={`rotate(${72*i})`} />)}
        <circle r="3" fill="#ffc860"/>
      </g>
      <path id="cloud" d="M0 0q16-6 33-5q14-12 36-6q23-20 51 1q25-2 43 7l31 3Z"/>
    </defs>
    <rect width="500" height="540" fill="url(#sky)"/>
    <circle cx="394" cy="152" r="205" fill="url(#sunlight)" opacity=".72"/>
    <circle cx="394" cy="152" r="43" fill="#fff7d4"/>
    <g fill="#fff4d7" opacity=".54" className="grove-clouds">
      <use href="#cloud" x="-40" y="147"/><use href="#cloud" x="351" y="179"/>
      <use href="#cloud" transform="translate(94 100) scale(.56)"/>
    </g>
    <g fill="none" stroke="var(--birds)" strokeLinecap="round" strokeWidth="1.7">
      <path d="M81 174q6-2 10 3q2-6 9-7M108 159q6 0 8 4q1-5 6-6M126 177q4-2 7 2q2-4 6-5"/>
    </g>
    <path fill="var(--ridge)" d="M0 195l56 28 28-8 48 23 47-13 61 38 48-12 36-22 17 3 61-39 16 10 13-3 69-40v174H0Z"/>
    <path fill="#56858c" opacity=".68" d="M0 227l39 6 23 14 24 2 77 34 82 17 32-13 79-26 19 3 67-24 58-37v130H0Z"/>
    <path fill="#346a73" d="M0 244q145 16 227 84H0ZM500 238q-52 45-192 83h192Z"/>
    <rect x="0" y="318" width="500" height="156" fill="url(#lake)"/>
    {repeat(48).map(i => <rect key={i} x={noise(i)*500} y={320+noise(i+92)*90} width={7+noise(i+400)*43} height="1.6" rx="1" fill="#fff7d3" opacity=".53"/>)}
    {[0,1].map(side => <g key={side} transform={side ? "translate(500 14) scale(-1 1)" : ""} fill="#255762">
      <path d="M0 286Q88 295 160 326L0 331Z"/>
      {repeat(31).map(i => <use key={i} href="#pine" transform={`translate(${i*5} ${299+i*.87}) scale(${(1-i/32)*(.4+noise(i+side*60)*1.6)})`}/>)}
    </g>)}
    <g fill="#174655">
      {repeat(22).map(i => <use key={i} href="#pine" transform={`translate(${i<11?i*8:500-(i-11)*8} 410) scale(${(1-(i%11)/14)*(2.6+noise(i+8)*3.4)})`}/>)}
      <path d="M0 343q95 33 144 77h215l141-67v180H0Z"/>
    </g>
    <path d="M-10 442Q197 350 514 428V550H-10Z" fill="url(#hill)"/>
    <path d="M0 456Q148 413 343 449T500 432v110H0Z" fill="#145561" opacity=".45"/>
    <path d="M0 463Q120 543 348 474Q437 446 500 449V540H0Z" fill="#103e49" opacity=".66"/>
    {repeat(145).map(i => {
      const x = noise(i)*500, y = 412 + Math.pow((x-250)/55,2) + noise(i+180)*130;
      return <g key={i} transform={`translate(${x} ${y}) scale(${.3+noise(i+831)*.8})`}>
        <path d="M0 0Q-3-10-11-13Q-9-5 0 0Q2-12 10-17Q9-6 0 0" fill={i%2 ? "#75ae79" : "#4a9c83"} opacity=".8"/>
        {i%3===0 && <use href="#bloom" fill={i%2 ? "#ffe3c8" : "#ffab98"} transform="translate(0 -10) scale(.39)"/>}
      </g>;
    })}
  </>;
});

// Each crown grows at a different point along its supporting branch.
const crowns = [
  [-79,-181,67], [79,-193,67], [4,-242,76], [-123,-147,54], [125,-160,52],
  [-120,-217,45], [114,-232,46], [-53,-258,57], [52,-273,55], [-6,-298,50],
  [-38,-204,64], [55,-224,56], [-149,-184,39], [147,-197,35], [1,-254,60],
];

const Foliage = memo(function Foliage({ index }: { index: number }) {
  const shade = ["#145456","#1b6860","#298270","#55a378","#99c679"];
  return <g>
    <ellipse cy="5" rx="49" ry="34" fill={shade[0]}/>
    {repeat(24).map(i => {
      const x = Math.cos(i*2.4)*noise(i+index)*(i > 18 ? 28 : 43);
      const y = 26 - i*2.7;
      return <ellipse key={i} cx={x} cy={y} rx={14+noise(i+33)*11} ry={11+noise(i)*9}
        fill={shade[Math.min(4,Math.floor((i+noise(i+index)*6)/6))]} />;
    })}
    {repeat(24).map(i => <path key={i} d="M0 0Q4-8 11-6Q9 1 0 0"
      transform={`translate(${noise(i+index)*90-45} ${noise(i+100)*61-40}) rotate(${noise(i)*110-40})`}
      fill={i%2 ? "#d3e987" : "#87d399"} opacity=".68"/>)}
  </g>;
});

export function Landscape({ progress, paused }: { progress: number; paused: boolean }) {
  const size = .47 + .53 * Math.sqrt(progress);
  return <svg viewBox="0 0 500 540" preserveAspectRatio="xMidYMax slice" aria-hidden data-paused={paused}>
    <Valley />
    <ellipse cx="236" cy="423" rx={size*114} ry="11" fill="#0c4144" opacity=".55"/>
    <g transform={`translate(250 420) scale(${size})`}>
      <g className="grove-sway">
        <path fill="url(#bark)" d="M-41 3Q-10-4-13-59Q-13-88-29-104Q-77-127-88-181Q-64-134-22-124Q-44-173-18-223Q-35-159-1-123Q8-153 8-175L-3-278Q21-213 21-178Q57-202 77-250Q82-193 19-158Q14-128 7-105Q74-119 115-185Q107-130 36-100Q6-85 11-44Q13-7 41 3L9 0L0 5L-14 0Z"/>
        <path d="M-8-83Q-39-135-124-149M-56-124Q-55-196-101-224M12-116Q65-131 85-211M7-198Q-40-226-54-266M2-80Q100-130 124-166" fill="none" stroke="#62403b" strokeWidth="6" strokeLinecap="round"/>
        {crowns.map(([x,y,r], i) => {
          const growth = i < 3 ? .88 + .12 * progress : Math.min(1, Math.max(i < 9 ? .34 : 0, (progress - (i-3)*.055)*3));
          return growth > 0 && <g key={i} transform={`translate(${x} ${y}) scale(${growth*r/60})`}>
            <Foliage index={i}/>
            {repeat(12).map(j => {
              const bloom = Math.min(1, Math.max(0, (progress-.6-noise(i*16+j)*.29)*10));
              return bloom > 0 && <use key={j} href="#bloom" fill={j%2 ? "#ffd3c2" : "#ff948e"}
                transform={`translate(${noise(i+j)*92-46} ${noise(i+3*j)*68-39}) scale(${bloom*(.4+noise(j)*.48)})`}/>;
            })}
          </g>;
        })}
      </g>
    </g>
    {repeat(18).map(i => <circle key={i} className="grove-mote" cx={noise(i+73)*500} cy={250+noise(i+19)*230}
      r={1+noise(i)*1.4} fill="#ffeda1" style={{animationDelay: -i*.82+"s"}} />)}
  </svg>;
}
