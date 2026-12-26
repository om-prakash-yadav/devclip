import { useEffect, useId, useRef } from "react";
import { animate } from "./puppyMotion";
import "./rover.css";

// Articulated drawing based on the supplied seated puppy reference.
// Coordinates below are in a 100-unit tall rig, facing left.
export function Rover({ horizontal, portrait=false }: {horizontal:boolean; portrait?:boolean}) {
  const id = useId().replace(/[^a-z0-9]/gi,"");
  const lane = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!portrait && lane.current) return animate(lane.current,horizontal);
  }, [horizontal,portrait]);
  const paint = (name:string) => "url(#" + id + name + ")";
  const paw = <g>
    <path d="M-9 1Q-11 -4 -4 -6Q4 -9 8 -3Q11 3 6 4Q-6 7 -9 1" fill={paint("foot")}/>
    <path d="M-5 3Q-6 1 -4 -1M0 4Q-1 2 1 0" fill="none" stroke="#b9730b" strokeWidth=".9" strokeLinecap="round"/>
  </g>;
  return <span ref={lane} aria-hidden className={"pup"+(portrait?" portrait":"")} data-mode="alert">
    <svg className="p-dog" viewBox="0 0 136 100">
      <defs>
        {[
          ["fur","#fff18a","#ffc820","#db8705","#85460b"],
          ["ear","#fff38a","#ffd02a","#fba40c","#ac5208"],
          ["foot","#ffe576","#ffc62b","#df860b","#935010"],
          ["muzzle","#fff6b5","#ffea7d","#f5b324","#c3740b"],
          ["nose","#55473d","#241d1c","#100e11","#030105"],
          ["tag","#ffffff","#fffefc","#efece5","#b1a78c"],
        ].map(([key,a,b,c,d])=><radialGradient key={key} id={id+key} cx=".58" cy=".36" r=".67">
          <stop stopColor={a}/><stop offset=".45" stopColor={b}/><stop offset=".83" stopColor={c}/><stop offset="1" stopColor={d}/>
        </radialGradient>)}
        <linearGradient id={id+"leg"}><stop stopColor="#975208"/><stop offset=".25" stopColor="#eca40d"/><stop offset=".63" stopColor="#ffdb45"/><stop offset="1" stopColor="#d88503"/></linearGradient>
        <linearGradient id={id+"red"}><stop stopColor="#9b0803"/><stop offset=".4" stopColor="#ff3021"/><stop offset=".7" stopColor="#e41407"/><stop offset="1" stopColor="#820b04"/></linearGradient>
      </defs>
      <ellipse cx="68" cy="95" rx="35" ry="3.7" opacity=".28" fill="#261714"/>
      <g className="p-facing"><g transform="translate(28 0)">
        <g className="p-sit">
          <g className="p-tail"><path d="M59 84Q78 85 89 78" fill="none" stroke="#da8607" strokeWidth="4.4" strokeLinecap="round"/>
            <path d="M60 83Q79 84 89 77" fill="none" stroke="#ffcf33" strokeWidth="1.9" strokeLinecap="round"/></g>
          <path d="M22 45Q35 35 46 42C56 44 67 68 65 81C65 95 42 93 30 82C21 73 18 61 22 45" fill={paint("fur")}/>
          <path d="M22 54Q18 63 20 71L16 85L10 91H24L30 66Z" fill={paint("leg")}/>
          <g transform="translate(13 91)">{paw}</g>
          <path d="M53 64C69 64 72 92 53 92H38L36 85L48 82C40 76 42 66 53 64" fill={paint("foot")}/>
          <g transform="translate(46 91)">{paw}</g>
          <path d="M34 56C44 55 42 67 38 75L34 91L24 92L29 75Q30 58 34 56" fill={paint("leg")}/>
          <g transform="translate(28 94)">{paw}</g>
        </g>
        <g className="p-walk">
          {[28,62,22,68].map((cx,i)=><g key={cx} className="p-leg" transform={"translate("+cx+" 58)"}>
            <g fill="none" stroke={i<2?"#ac5e09":"#f6ab11"} strokeLinecap="round" strokeLinejoin="round">
              <path className="upper" strokeWidth={i%2?14:11}/>
              <path className="lower" strokeWidth="8"/>
            </g>
            <g className="paw" style={{filter:i<2?"brightness(.72)":undefined}}>{paw}</g>
          </g>)}
          <g className="p-back">
            <path className="p-run-tail" d="M66 60Q83 61 90 45" stroke="#ffbd19" strokeWidth="5" strokeLinecap="round" fill="none"/>
            <path d="M12 46Q21 36 33 40Q41 48 61 46C83 44 84 75 68 73Q52 67 38 73Q10 80 12 46" fill={paint("fur")}/>
          </g>
        </g>
        <g className="p-neck">
          <path d="M23 34L25 47L46 45L44 33" fill={paint("fur")}/>
          <path d="M23 37Q35 42 45 35L47 41Q39 47 24 44Z" fill={paint("red")}/>
          <g className="p-tag"><path d="M27 42L26 46" stroke="#ad945e" strokeWidth="2"/>
            <ellipse cx="26" cy="47" rx="3.7" ry="4.1" fill={paint("tag")}/></g>
          <g className="p-head">
            <path className="p-far-ear" d="M19 6Q11 2 4 17C-3 33 10 37 12 25Q14 12 21 13Z" fill={paint("ear")}/>
            <path d="M16 12C17 -1 32 -1 42 4Q55 10 49 27C47 40 29 41 20 34Q11 28 16 12" fill={paint("fur")}/>
            <path d="M17 27C14 22 22 18 29 20Q45 20 43 29Q41 39 28 36Q19 35 17 27" fill={paint("muzzle")}/>
            <g className="p-ear">
              <path d="M43 7C53 2 65 14 65 30Q65 41 56 39C48 36 57 17 45 14Z" fill={paint("ear")}/>
              <path d="M49 10Q62 11 62 30Q59 16 49 10" fill="#fff598" opacity=".55"/>
            </g>
            {[25,37].map((cx,i)=><g key={cx} transform={"translate("+cx+" "+(i?16:14)+") rotate("+(i?10:-6)+")"}>
              <g className="p-eye">
                <ellipse rx="6.6" ry="8.1" fill={paint("tag")}/>
                <g className="p-gaze">
                  <ellipse cx="-.6" cy=".4" rx="3.4" ry="4.7" fill="#0f0a08"/>
                  <ellipse cx=".5" cy="-1.8" rx=".95" ry="1.2" fill="white"/>
                </g>
              </g>
              <path className="p-lid" d="M-5 1Q0 5 5 1" stroke="#472402" strokeWidth="1.8" fill="none" strokeLinecap="round"/>
            </g>)}
            <path d="M20 23C20 17 32 18 34 23C35 29 22 31 20 23" fill={paint("nose")}/>
            <ellipse cx="24" cy="21" rx="2.3" ry="1.1" fill="#fff" opacity=".48"/>
            <path className="p-mouth" d="M19 29Q23 32 27 31T37 32" stroke="#54290b" strokeWidth="1.55" strokeLinecap="round" fill="none"/>
            <g className="p-smile"><path d="M19 28Q27 33 38 28Q32 41 19 28" fill="#562419"/><path d="M25 32Q28 42 33 32" fill="#f27d6b"/></g>
            <g className="p-letter" transform="translate(27 31) rotate(12)">
              <path d="M0 0L-27 -5L-12 10L-7 4Z" fill="#f7ffff" stroke="#359ab0"/>
              <path d="M-7 4L-27 -5L-11 6L-7 10" fill="#77d3ec"/>
            </g>
          </g>
        </g>
      </g></g>
    </svg>
    <svg className="p-plane" viewBox="0 0 40 28"><path d="M1 9L39 1L21 27L15 16Z" fill="#fff" stroke="#4398c8"/><path d="M15 16L39 1L19 19L13 25" fill="#7edfff"/></svg>
  </span>;
}
