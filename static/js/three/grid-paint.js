// Optional exhibition liveries for archived race replays. The grid spans
// multiple seasons. Paint is laid out on the native three-view NOVA sheet,
// independently of the timing feed, driver selection and team colours.
import { seasonPrint, seasonFlap, astonWings } from "./gp-prints.js";

const black="#2b2c30", milk="#dededf", red="#dd1126";
const grid=[
  // Body, contrast panel, accent, sidepod ink, engine cover, sidepod,
  // halo, rear plane, nose, car numbers and satin fraction.
  ["Ferrari",   "#cf0d19",black,    "#ffcc18",milk, "Santander", "CEVA",      "DXC",          "hp",         "aws",      [16,55],0.74],
  ["Mercedes",  "#1d2027","#00c8c1","#ae152e",milk, "AMG",       "PETRONAS",  "INEOS",        "PETRONAS",   "AMG",      [44,63],0.29],
  ["Red Bull",  "#1b2946","#ed1729","#ffbf07",milk, "Red Bull",  "ORACLE",    "Sui",          "BYBIT",       "Mobil 1",  [1,11],0.94],
  ["McLaren",   "#ff7f06",black,    "#ec6414",black,"Chrome",    "OKX",       "android",      "OKX",        "DP WORLD", [4,81],.61],
  ["Alpine",    "#12151d","#ee85b1","#0644ac","#084778","E-TECH", "BWT",       "BINANCE",      "ALPINE",     "Castrol",  [10,31],0.44],
  ["Aston",     "#007f85","#c8ec0d","#003e45",milk, "ASTON MARTIN","aramco",  "BOSS",         "aramco",        "JCB",      [14,18],.64],
  ["Haas",      "#1d1e25",milk,     "#da1127",milk,"MoneyGram","HAAS",    "Haas",         "HAAS",       "MG",       [20,27],0.29],
  ["Williams",  "#153da1","#069dea","#e4262b",milk, "DURACELL",  "KOMATSU",   "KRAKEN",       "WILLIAMS",   "Gulf",   [23,2],0.52],
  ["AlphaTauri","#dededb","#142238","#de2136",milk, "ALPHATAURI","ALPHATAURI","ORLEN",        "ORLEN", "HONDA",    [22,3],0.45],
  ["Alfa",      "#c60b24","#18191c","#db1a2c",milk, "Alfa Romeo","Stake",     "WEB",          "Alfa Romeo", "ORLEN",    [77,24],0.19],
  ["Racing Point","#eda5c7","#102267","#f3e9f2","#0b4286","SportPesa","BWT", "BWT",          "SportPesa",  "Claro",    [11,18],0.35]
].map(([name,body,band,accent,ink,engine,pod,halo,wing,nose,numbers,satin])=>
  ({name,body,band,accent,ink,engine,pod,halo,wing,nose,numbers,satin,
    metallic:name==="Aston" ? .55 : 0,
    garage:{owner:name,name,color:name==="Mercedes" ? band : body}}));

// The two seats share a chassis design. Helmet shell, flash and helmet
// number stay distinct even on teams that share a number across eras.
const helmets={
  Ferrari:      [[0xcd1321,0xf0eee7,0xcc7164],[0xdc1623,0xffc71c,0xc693c3]],
  Mercedes:     [[0xe4f130,0x681a94],[0x29adfc,0x111528]],
  "Red Bull":   [[0xf4f1e9,0x142459,0xc891ac],[0xd8fa2f,0x2341ac,0xf4af6f]],
  McLaren:      [[0xe4ff06,0x161943,0xc2bde1],[0x1063d3,0xeb3822,0x9caed6]],
  Alpine:       [[0x3845ce,0xf2a2cd],[0xda1628,0x243d92]],
  Aston:        [[0x1164c5,0xf5eb0d,0x4982ff],[0x05392b,0xafef40,0xc19438]],
  Haas:         [[0xf8f7f1,0xb6141b],[0xedfc1e,0x182535]],
  Williams:     [[0x158de9,0xef2618],[0xbde2f7,0x1e3f9d]],
  AlphaTauri:   [[0xf3f0ed,0xe8132f],[0x2c1650,0xff7288]],
  Alfa:         [[0x1c64b1,0xf8f0db],[0xe9e4dd,0x951a33]],
  "Racing Point":[[0xbaee2d,0xeb86b4],[0xede7ed,0x1c3a89]]
};

// Paint, radius, half-width, secondary ring and retention collar.
export const exhibitionBands={
  McLaren:      [0xe77811,.143,.024,0xc4f623,0xacd72a],
  Mercedes:     [0x484750,.093,.0034,0x09f839,0x58bd2f],
  Ferrari:      [0xda111b,.14,.049,0xffc821,0xd7fa25],
  "Red Bull":   [0xce1024,.201,.006,0xd6ef22,0xd6ef22],
  Alpine:       [0x0088e9,.158,.011,0x263951,0x80df29],
  Aston:        [0xbabd11,.090,.004,0x003931,0xb43619],
  Williams:     [0xc7d8dd,.187,.006,0x13274b,0xdd3923],
  Haas:         [0xeae7e5,.119,.010,0x791416,0xc3e816],
  AlphaTauri:   [0xdb0a19,.098,.012,0xdb0a19,0xdfde5b],
  Alfa:         [0xbe0d1d,.144,.022,0x411215,0xd23b1f],
  "Racing Point":[0xf598c3,.168,.006,0x243065,0xc1e32c],
};

export function exhibitionTrim(team,number) {
  const [shell,flash,visor]=helmets[team.name][team.numbers.indexOf(number)];
  // On the other cars the outer fairing is unpainted carbon.
  const hoop=["Ferrari","McLaren","Alfa","Racing Point","Red Bull"].includes(team.name);
  const style=team.name==="Ferrari" ? (+number===16 ? 1 : 2)
    : team.name==="McLaren" ? (+number===4 ? 3 : 5)
    : team.name==="Red Bull" ? 6
    : team.name==="Aston" && +number===14 ? 4 : 0;
  return {shell,flash,visor,metallic:team.metallic,silver:team.name==="Mercedes",
    bull:team.name==="Red Bull",papaya:team.name==="McLaren",split:team.name==="Ferrari",
    hoop:team.name==="Haas" ? milk : hoop ? team.body : null,
    intake:team.name==="Red Bull" ? team.accent : team.name==="Ferrari" ? team.body
      : team.name==="Mercedes" ? "#be0e23" : null,style};
}


// The two mirror stays and the helmet use the same short, connected
// script, with different sizes and ink. Keep the loop open at small sizes.
export function rivaScript(ctx,width) {
  ctx.save();
  ctx.scale(width/100,width/100);
  ctx.translate(-50,-12);
  ctx.lineJoin=ctx.lineCap="round";
  ctx.strokeStyle=ctx.fillStyle;
  ctx.lineWidth=3.6;
  ctx.stroke(new Path2D(
    "M2 23 17 5 M4 12 C7 3 37 -1 37 6 C37 11 22 15 10 15 " +
    "C21 14 27 25 42 16 M43 12 Q32 28 50 16 L55 12 " +
    "C48 27 60 22 68 12 M89 12 C80 8 67 17 71 20 C76 24 84 17 89 12 " +
    "Q80 25 98 18"
  ));
  ctx.beginPath();
  ctx.ellipse(47,6,3.1,2.4,-.52,0,2*Math.PI);
  ctx.fill();
  ctx.restore();
}

// Helmet crown on the lower left of the shared print sheet. The bands
// around it are painted in shell coordinates and run past the shoulders.
// The front and side-emblem strips wrap separately. This tile lies
// between the isolation triangle and the right edge of the helmet sheet.
function wokingCrown(ctx,tools,flash) {
  const {shape,text,rect}=tools;
  const yellow=flash ? "#e2ff14" : "#ffef27", ink="#0c121d";
  ctx.save();ctx.translate(471,170);
  ctx.beginPath();ctx.rect(-37,-40,74,80);ctx.clip();
  rect(flash ? yellow : "#0888df",-37,-40,74,80);
  for(const s of [-1,1]) {
    ctx.save();ctx.scale(s,1);
    ctx.fillStyle=ink;
    ctx.fill(new Path2D("M7-32Q24-22 39-20V16Q24 25 7 28Z"));
    if(!flash) {
      shape("#132894",[[0,-31],[9,-31],[7,37],[0,37]]);
      shape("#f23923",[[6,-26],[8,-26],[8,23],[38,13],[38,17],[8,29],[7,32]]);
      shape(milk,[[6,-26],[7,-26],[6.9,28],[6.5,32],[6,32]]);
      shape(milk,[[7,28],[37,16],[37,17],[9,29],[7,33]]);
      shape("#ef3d29",[[27,22],[37,19],[37,33],[35,32]]);
      for(let i=0;i<3;i++)
        shape("#67d1f3",[[9+i*4,29-i],[11+i*4,29-i],[12+i*4,34],[10+i*4,34]]);
    }
    for(let i=0;i<3;i++) {
      const u=10+i*2.5;
      shape("#b9f50f",[[u,2],[u+1.8,.8],[u+2.1,5],[u+1,16-i],[u+.82,6]]);
    }
    ctx.restore();
    text("MONSTER",s*26,5,15,6,milk,-s*.23);
    text("ENERGY",s*26,10,11,3,"#b9f50f",-s*.23);
  }
  rect(yellow,-6.3,-12,12.6,45);
  if(flash) {
    // A continuous keyline curls round the fluorescent enamel.
    ctx.strokeStyle=ink;ctx.lineWidth=1.25;
    for(let i=0;i<4;i++) {
      ctx.save();ctx.translate(0,-32+i*14);
      ctx.stroke(new Path2D("M-25-6C-4-14-15 12-3 4S4-9 6-2S10 7 18-3S33 3 38-1"));
      ctx.restore();
    }
  } else {
    for(const s of [-1,1]) {
      shape("#094097",[[0,-24],[6*s,-24],[5*s,-15],[0,-8]]);
      shape(milk,[[0,-18],[.7*s,-15],[2*s,-14],[.6*s,-13],[1*s,-10],[0,-12]]);
    }
  }
  ctx.save();ctx.scale(1,2.3);tileWord(ctx,0,3.5,1.13,ink);ctx.restore();
  ctx.restore();
}

export function helmetDecal(ctx,team,number) {
  const [base,accent]=helmets[team.name][team.numbers.indexOf(+number)];
  const paint=n=>"#"+n.toString(16).padStart(6,"0");
  const luminance=n=>((n>>16)*.213+((n>>8)&255)*.715+(n&255)*.072);
  const bright=luminance(accent)>126;
  const key=bright ? black : milk;
  const ferrari=team.name==="Ferrari";
  const bull=team.name==="Red Bull";
  const papaya=team.name==="McLaren";
  const tools=printTools(ctx,team.name);
  const {rect,text,dot}=tools;
  const front=+number===team.numbers[0];
  ctx.save();
  ctx.translate(112,183);
  // Speed stripes run under the numerals, clear of the visor vents.
  ctx.transform(1,0,-0.24,1,0,0);
  if(!ferrari && !papaya && !bull)for(const sign of [-1,1]) {
    ctx.save();
    ctx.scale(sign,1);
    for(let i=0;i<3;i++) {
      ctx.fillStyle=[key,paint(accent),paint(base)][i];
      ctx.beginPath();
      ctx.moveTo(12,-15+i*8);
      ctx.lineTo(78-i*7,-17+i*9);
      ctx.lineTo(62-i*7,-12+i*9);
      ctx.lineTo(12,-10+i*8);
      ctx.fill();
    }
    ctx.restore();
  }
  if(ferrari && !front) {
    // Two slanted figures in red enamel, with a narrow keyline.
    const five=new Path2D("M-24 -24 H20 V-15 H-11 L-12 -6 H11 Q21 -6 21 5 V14 Q21 23 11 23 H-24 V14 H8 Q10 14 10 11 V6 Q10 3 7 3 H-24Z");
    ctx.scale(1.065,1.13);
    for(const sign of [-1,1]) {
      ctx.save();ctx.translate(1+24*sign,0);
      ctx.strokeStyle="#b89e75";ctx.lineWidth=2.75;ctx.stroke(five);
      ctx.strokeStyle=black;ctx.lineWidth=1.7;ctx.stroke(five);
      ctx.fillStyle="#ff0c1c";ctx.fill(five);
      ctx.strokeStyle="#5e141a";ctx.lineWidth=.79;
      ctx.beginPath();
      ctx.moveTo(-24,19);ctx.lineTo(11,19);ctx.quadraticCurveTo(16,19,16,12);
      ctx.lineTo(16,0);ctx.moveTo(20,-19);ctx.lineTo(-20,-19);
      ctx.lineTo(-20,-2);ctx.stroke();
      ctx.restore();
    }
  } else if(!ferrari) {
    ctx.font="1000 51px Arial, sans-serif";
    ctx.strokeStyle=luminance(base)>126 ? black : milk;
    ctx.lineWidth=6;ctx.strokeText(number,0,1,78);
    ctx.strokeStyle=key;ctx.lineWidth=2.5;ctx.strokeText(number,0,1,78);
    ctx.fillStyle=paint(accent);ctx.fillText(number,0,1,78);
  }
  ctx.restore();
  ctx.save();
  ctx.translate(112,230);
  if(!ferrari) {
    ctx.font="italic 900 16px Arial";
    ctx.lineWidth=2;
    ctx.strokeStyle=black;ctx.strokeText(team.engine,0,0,90);
    ctx.fillStyle=milk;ctx.fillText(team.engine,0,0,90);
  } else {
    ctx.fillStyle=front ? "#ffe75b" : "#edc869";
    rivaScript(ctx,front ? 112 : 91);
  }
  if(ferrari && !front) {
    for(const [i,colour] of ["#077643",milk,red].entries()) {
      ctx.fillStyle=colour;ctx.fillRect(-33+i*22,13,22,3);
    }
  }
  ctx.restore();
  // The body and helmet share paint colours, but the closer partner
  // marks on the side of the helmet have their own aspect ratio.
  if(bull) {
    // The horizontal tape above the visor fits vertically between
    // the driver's number and the extinguisher label on the sheet.
    ctx.save();ctx.translate(242,173);ctx.rotate(Math.PI/2);
    rect("#151424",-38,-10,76,20);
    rect("#171528",-37,-8.5,74,17);
    for(const s of [-1,1]) {
      rect(milk,s*31-6,-6,12,12);
      text("Mobil",s*31,0,11,4.8,"#10174a");
    }
    text("ORACLE",0,.45,48,14,"#e7e2de");
    ctx.restore();
    // Red and gold rim above the visor. Unroll both crests
    // around the temple vents and follow the shell up to the crown.
    ctx.save();ctx.translate(471,170);
    ctx.beginPath();ctx.rect(-37,-40,74,80);ctx.clip();
    const field=paint(base), rim=paint(accent);
    rect(field,-37,-40,74,80);
    for(const sign of [-1,1]) {
      ctx.save();ctx.scale(sign,1);
      tools.shape(rim,[[6,-30],[10,-40],[37,-40],[37,6],[29,-1],[11,-13]]);
      tools.shape(team.band,[[7,-23],[10,-36],[20,-30],[35,-32],[16,-23],[9,-12]]);
      tools.shape(milk,[[9,-24],[11,-32],[20,-28],[13,-26],[9,-16]]);
      tools.shape(rim,[[13,27],[37,12],[37,40],[0,40],[0,35]]);
      tools.shape(team.band,[[15,26],[37,15],[37,23],[9,33]]);
      ctx.restore();
    }
    ctx.save();ctx.scale(.761,.88);ctx.translate(0,-.8);
    dot(team.accent,0,2,11);
    for(const s of [-1,1]) {
      ctx.save();ctx.scale(s*.187,.335);ctx.translate(89,127);
      chargingBull(ctx,team);ctx.restore();
    }
    text("Red Bull",0,19,43,14,"#dc1124",0,1.4,milk);
    ctx.restore();ctx.restore();
    rect("#101b39",257,218,218,34);
    dot(team.accent,368,235,16);
    for(const s of [-1,1]) {
      ctx.save();ctx.translate(366,235);
      ctx.scale(s*.59,.52);ctx.translate(89,127);
      chargingBull(ctx,team);ctx.restore();
    }
  } else if(ferrari) {
    text("Santander",366,226,177,22);
    text("Bitdefender",366,245,112,14);
  } else if(papaya) {
    wokingCrown(ctx,tools,front);
    rect("#15151c",257,218,218,34);
    text("android",392,235,130,24);
    dot("#31aa47",291,235,14);
    dot("#f2c120",291,235,11);
    dot("#dc2214",291,235,9);
    dot("#1877dc",291,235,6);
  } else {
    text(team.engine,366,235,193,26,milk,0,3.8);
  }
}

export function exhibitionReplay(query) {
  return query.get("grid")==="gp" && ["director","pit"].includes(query.get("broadcast"));
}

export function exhibitionTeam(car,cars,query) {
  if(car.liv || !Number.isInteger(car.slot) || ![1,2].includes(car.num))return null;
  if(!exhibitionReplay(query))return null;
  // Driver IDs have gaps when teams rotate out of a division. Assign
  // every stable garage slot a pair, independent of running order.
  const slots=Array.from(new Set(cars.map(c=>c.slot))).sort((a,b)=>a-b);
  return grid[slots.indexOf(car.slot)] ?? null;
}


// The standard chassis has raised white lettering on all four wing
// endplates. It shares the rigid hardware batch with the car fittings.
// Remove only those islands on exhibition cars. No vertex buffer copy,
// extra draw call, or change to the stock rig or customer paint.
const blankWings=new WeakMap();
export function exhibitionWings(source) {
  const {position,color}=source.attributes;
  if(!color || !source.index)return source;
  if(blankWings.has(source))return blankWings.get(source);
  const badge=i=>{
    if(color.getX(i)<0.89 || color.getY(i)<0.89 || color.getZ(i)<0.89)return false;
    const x=position.getX(i), y=position.getY(i), z=Math.abs(position.getZ(i));
    return (x>2.38 && x<2.56 && y>0.16 && y<0.21 && z>0.97) ||
      (x< -2.59 && x> -2.91 && y>0.55 && y<0.64 && z>0.54);
  };
  const {array}=source.index;
  const faces=[];
  for(let j=0;j<array.length;j+=3) {
    if(badge(array[j]) && badge(array[j+1]) && badge(array[j+2]))continue;
    faces.push(array[j],array[j+1],array[j+2]);
  }
  let blank=source;
  if(faces.length!==array.length) {
    blank=new source.constructor();
    for(const [key,attr] of Object.entries(source.attributes))blank.setAttribute(key,attr);
    blank.setIndex(faces);
    blank.computeBoundingSphere();
  }
  blankWings.set(source,blank);
  return blank;
}

// Small partners occupy separate removable panels, away from the
// intake and the number. Endplate, sill, sidepod and cockpit markings.
const partners={
  Ferrari: ["Ray-Ban","aws","CEVA","PUMA","BANG & OLUFSEN","VISTAJET"],
  McLaren: ["DP WORLD","OKX","Dropbox","DEWALT","webex","RICHARD MILLE"],
  Mercedes: ["IWC","AMD","INEOS","CrowdStrike","TeamViewer","G42"],
  "Red Bull": ["BYBIT","Mobil 1","HONDA","RAUCH","TAG HEUER","telcel"],
  Alpine: ["Castrol","E-Tech","BINANCE","MAPFRE","Microsoft","bp"],
  Aston: ["JCB","PERONI","SentinelOne","EPOS","Vantage","BOSS"],
  Haas: ["Haas","MoneyGram","Chipotle","Pirelli","Palm Angels","Tricorp"],
  Williams: ["KRAKEN","Gulf","Stephens","Jumeirah","Acronis","PUMA"],
  AlphaTauri: ["HONDA","ORLEN","ALPHATAURI","Pirelli","Ravenol","Fantom"],
  Alfa: ["ORLEN","WEB","Stake","Singha","Accelleron","Pirelli"],
  "Racing Point": ["Claro","JCB","BWT","NEC","Bombardier","SportPesa"]
};

// The axes below match the projection used by custom paint. The top of
// each side sheet is the air intake. Keep all text readable on both sides.
function printTools(ctx,name) {
  ctx.lineJoin="round";
  ctx.textAlign="center";
  ctx.textBaseline="middle";
  function shape(col,points) {
    ctx.beginPath();
    for(const p of points) ctx.lineTo(p[0],p[1]);
    ctx.closePath();
    ctx.fillStyle=col;
    ctx.fill();
  }
  function rect(col,x,y,w,h) {
    ctx.fillStyle=col;
    ctx.fillRect(x,y,w,h);
  }
  function dot(col,x,y,r) {
    ctx.fillStyle=col;
    ctx.beginPath();
    ctx.arc(x,y,r,0,Math.PI*2);
    ctx.fill();
  }
  function text(str,x,y,w,h,colour=milk,rot=0,stroke=0,outline=black) {
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(rot);
    const italic=["Ferrari","Haas","Alfa","Aston"].includes(name) || typeof str==="number";
    const family=str==="Alfa Romeo" || str==="Ferrari" ? "Georgia" : "Arial";
    ctx.font=(italic ? "italic " : "")+(str==="ORACLE" ? "500 " : "900 ")+h+"px "+family+",sans-serif";
    ctx.scale(Math.min(1.8,w/Math.max(1,ctx.measureText(str).width)),1);
    if(stroke) {
      ctx.lineWidth=stroke;
      ctx.strokeStyle=outline;
      ctx.strokeText(str,0,0);
    }
    ctx.fillStyle=colour;
    ctx.fillText(str,0,0);
    ctx.restore();
  }
  function shell(x,y,r) {
    ctx.save();
    ctx.translate(x,y);
    ctx.scale(r/20,r/20);
    // Scalloped bottom, flat hinge and tapered channels between ribs.
    const edge=new Path2D("M-20 1 C-20 -24 20 -24 20 1 L11 11 L10 16 L2 16 "+
      "Q0 18 -2 16 L-10 16 L-11 11 Z");
    ctx.lineWidth=2;
    ctx.strokeStyle="#fff6e4"; ctx.stroke(edge);
    ctx.fillStyle="#dd1221"; ctx.fill(edge);
    ctx.fillStyle="#ffc516";
    ctx.fill(new Path2D("M-8 13 L-9 9 L-17 0 Q-17 -2 -16 -4 L-7 7 "+
      "L-15 -6 Q-14 -8 -12 -9 L-5 6 L-10 -11 Q-9 -12 -6 -13 L-3 6 "+
      "L-4 -14 Q0 -15 4 -14 L3 6 L6 -13 Q9 -12 10 -11 L5 6 "+
      "L12 -9 Q14 -8 15 -6 L7 7 L16 -4 Q17 -2 17 0 L9 9 L8 13 Z"));
    ctx.restore();
  }
  return {shape,rect,dot,text,shell};
}

// The small square beside the isolator holds the badges on both
// gauntlets. Leave a gutter between the cuff and the helmet strip.
export function glovePatches(ctx) {
  const {rect,shell}=printTools(ctx,"Ferrari");
  ctx.save();
  ctx.translate(475,170);
  ctx.scale(.62,.625);
  ctx.translate(0,-23);
  const shield=new Path2D("M-18 -18 Q0 -22 18 -18 L17 -1 Q17 13 0 22 Q-17 13 -17 -1 Z");
  ctx.fillStyle="#ffcd16";
  ctx.fill(shield);
  ctx.strokeStyle="#131317";
  ctx.lineWidth=1.3;
  ctx.stroke(shield);
  rect("#128157",-16,-17,11,2.3);
  rect("#fafafa",-5,-17,10,2.3);
  rect("#c71118",5,-17,11,2.3);
  ctx.fillStyle="#151516";
  ctx.fill(new Path2D("M-6 -14 L-4 -12 Q1 -12 1 -7 L2 -5 L5 -3 Q10 -1 7 4 "+
    "L5 6 L6 12 L8 14 L3 14 L3 6 L1 5 L-3 11 L-3 14 L-7 14 L-5 10 L0 3 "+
    "L-3 0 L-8 0 L-11 5 L-11 0 L-9 -2 L-5 -2 L-9 -5 L-12 -3 L-10 -7 L-4 -5 "+
    "L-3 -9 L-8 -8 L-9 -10 Z M7 0 Q11 0 11 -6 L14 -10 L13 -4 Q12 3 7 2 Z"));
  ctx.translate(0,44);
  shell(0,0,17);
  ctx.restore();
}

// The same four slashes appear on a curved halo, the rear plane and
// the front slots. Scale the two axes separately for each projection.
export function hpRoundel(ctx,x,y,rx,ry=rx) {
  ctx.save();
  ctx.translate(x,y);
  ctx.scale(rx,ry);
  ctx.beginPath();
  ctx.arc(0,0,1,0,Math.PI*2);
  ctx.clip();
  ctx.fillStyle="#0579be";
  ctx.fillRect(-1,-1,2,2);
  ctx.transform(1,0,-.355,1,0,0);
  ctx.fillStyle="#fff";
  ctx.fillRect(-.69,-1.1,.21,1.46);
  ctx.fillRect(-.33,-.31,.21,.67);
  ctx.fillRect(-.49,-.38,.29,.16);
  ctx.fillRect(.03,-.38,.21,1.5);
  ctx.fillRect(.39,-.31,.21,.61);
  ctx.fillRect(.22,-.38,.31,.16);
  ctx.fillRect(.23,.2,.30,.16);
  ctx.restore();
}

export function alternateFlap(ctx,name) {
  return seasonFlap(ctx,printTools(ctx,name),name);
}

// Each letter occupies a three by three matrix. Keep the individual
// tiles on the curved side panel and both sides of the DRS actuator.
function tileWord(ctx,x,y,unit,colour,angle=0) {
  ctx.save();
  ctx.translate(x,y);
  ctx.rotate(angle);
  ctx.scale(unit,unit);
  ctx.fillStyle=colour;
  for(const [i,mask] of [0x1ef,0x15d,0x155].entries()) {
    for(let j=0;j<9;j++)if(mask&(1<<j))
      ctx.fillRect(3.38*(i-1)+j%3-1.48,Math.floor(j/3)-1.48,.96,.96);
  }
  ctx.restore();
}
// The Dutch GP car uses a narrow wordmark on the airbox and pod,
// with the square version on each endplate.
function wokingBadge(ctx,tools,x,y,width,angle,square=false) {
  const {rect,text,shape}=tools, ink="#151622";
  ctx.save();
  ctx.translate(x,y);ctx.rotate(angle);
  ctx.scale(width/40,width/40);
  if(square) {
    rect(ink,-18,-18,36,3);rect(ink,-18,15,36,3);
    rect(ink,-18,-17,3,34);rect(ink,15,-17,3,34);
    shape(ink,[[-10,-12],[11,-12],[11,-9],[3,2],[-5,2],[3,-7],[-10,-7]]);
    text("ELEVEN",0,5,23,6.7,ink);
    rect(ink,-5,8,7,6);
  } else {
    shape(ink,[[-20,-5],[-12,-5],[-12,-3],[-16,6],[-19,6],[-15,-3],[-20,-3]]);
    text("-ELEVEN",4,0,31,12,ink);
  }
  ctx.restore();
}

// The nose cap and the two adjacent elements share a single printed
// layout. Distances down the sheet follow the unrolled chords in aero.js.
function wokingNose(ctx,{shape,rect,dot,text},{body,band},number) {
  const ink="#191a23";
  text("android",0,172,56,12,ink);
  text(number,0,229,51,38,ink);
  text("Hilton",0,267,35,13,ink);
  rect(ink,-19,257,38,.67);rect(ink,-19,275,38,.67);
  text("FOR THE STAY",0,279,32,4,ink);
  text("alteryx",0,296,35,11,ink);
  text("Webex",0,312,34,10,ink);
  text("by cisco",0,318,14,4,ink);
  ctx.strokeStyle=ink;ctx.lineWidth=.67;
  ctx.beginPath();ctx.ellipse(0,333,14.5,7.3,0,0,2*Math.PI);ctx.stroke();
  text("Estrella",0,330,17,5,ink);
  text("Galicia",0,335,16,6,ink);
  text("FxPro",0,349,28,9,ink);
  for(const i of [-2,-1,0,1,2]) {
    ctx.save();ctx.translate(0,366);ctx.rotate(i*.56);
    shape(ink,[[0,0],[-1.45,-5.8],[0,-7],[1.45,-5.8]]);
    ctx.restore();
  }
  text("CNBC",0,369,21,7,ink);
  text("PIRELLI",0,382,20,6,ink);
  // The dark carbon tip returns around both sides. Keep the circular
  // mark off the rolled edge and the opening in the end of the nose.
  shape(band,[[-38,389],[-17,389],[0,394],[17,389],[38,389],[38,454],[-38,454]]);
  for(const [i,col] of ["#e0462c","#eab828","#0ca66a"].entries()) {
    const start=(i-1)*2*Math.PI/3-Math.PI/6;
    ctx.fillStyle=col;
    ctx.beginPath();ctx.moveTo(0,406);ctx.arc(0,406,10.3,start,start+2*Math.PI/3+.035);ctx.fill();
  }
  dot(milk,0,406,5.2);dot("#1475c5",0,406,4.1);
  ctx.fillStyle=body;
  ctx.fill(new Path2D("M-7 421 Q11 415 2 426 Q6 421 -7 421Z"));
  for(const s of [-1,1]) {
    ctx.save();ctx.scale(s,1);
    rect(band,37,338,161,117);
    // A solid stripe on the top blade, one tiled word across the
    // following pair, and exposed carbon on the leading element.
    shape(body,[[47,349],[183,346],[178,360],[47,361]]);
    rect(body,48,367,135,17);
    shape(body,[[52,392],[183,391],[178,406],[57,405]]);
    ctx.restore();
    ctx.save();
    ctx.translate(s*114,386);ctx.scale(1,1.18);
    tileWord(ctx,0,0,11.1,ink);
    ctx.restore();
  }
}

function bridgeMark(ctx,text,x,y,width,angle) {
  ctx.save();ctx.translate(x,y);ctx.rotate(angle);
  // Counter the rake of the pod undercut in the side projection.
  ctx.transform(1,0,2.35*angle,1,0,0);
  ctx.scale(width/72,.86*width/72);
  ctx.lineWidth=3.7;
  ctx.strokeStyle=milk;
  ctx.lineCap="round";
  ctx.beginPath();
  for(const [i,h] of [3,9,16,9,3,9,16,9,3].entries()) {
    const u=(i-4)*8.1;
    ctx.moveTo(u,-8-.5*h);
    ctx.lineTo(u,-8+.5*h);
  }
  ctx.stroke();
  text("C I S C O",0,10,65,20);
  ctx.restore();
}

// One mark straddles the two upper flaps. Their independent chord
// charts put the slot through the counters of the lettering.
export function bybit(ctx,x,y,w,h) {
  ctx.save();
  ctx.translate(x-w/2,y-h/2);
  ctx.scale(w/126,h/32);
  ctx.fillStyle=milk;
  const b=new Path2D("M0 0H15Q26 0 26 8Q26 14 21 16Q27 18 27 24Q27 32 16 32H0Z " +
    "M8 6H14Q18 6 18 10Q18 13 14 13H8Z M8 19H15Q19 19 19 22.5Q19 26 15 26H8Z");
  ctx.fill(b,"evenodd");
  ctx.fill(new Path2D("M28 0H37L43 13L49 0H58L47 20V32H39V20Z M98 0H126V7H116V32H108V7H98Z"));
  ctx.save();ctx.translate(59,0);ctx.fill(b,"evenodd");ctx.restore();
  ctx.fillStyle="#feb817";
  ctx.fillRect(88,-4,7.6,32);
  ctx.restore();
}

export function papayaFlap(ctx,team) {
  ctx.fillStyle=team.body;
  ctx.fillRect(-256,-32,512,64);
  ctx.save();
  ctx.scale(1,.74);
  for(const side of [-1,1])tileWord(ctx,side*100,0,15,team.band);
  ctx.restore();
}

// One white field across the two sides of the DRS flap. The face
// coordinate changes sign when viewed from ahead.
export function maranelloFlap(ctx) {
  const {shape}=printTools(ctx,"Ferrari");
  shape(milk,[[-148,-32],[148,-32],[179,32],[-179,32]]);
  for(const sign of [-1,1])hpRoundel(ctx,sign*59,0,26,21);
}

// The nose cap lies between the fixed wing roots. Lay the roundel
// across the two upper flaps, leaving the slot edges in bare carbon.
function maranelloNose(ctx,number,body,accent) {
  const {shape,rect,text,shell}=printTools(ctx,"Ferrari");
  for(const sign of [-1,1]) {
    ctx.save();
    ctx.scale(sign,1);
    // The gold and ivory lines turn down the shoulders of the tub.
    // Leave the sides of the detachable crash nose in Rosso Corsa.
    shape("#f3e7cf",[[35,203],[36,212],[35,231],[33.9,210]]);
    shape(accent,[[33.7,205],[35,205],[34.8,216],[32.7,223]]);
    shape(milk,[[49,340],[132,340],[123,364],[111,387],[49,387]]);
    shape(body,[[21,409],[141,409],[172,426],[176,444],[13,445],[0,439]]);
    ctx.restore();
    hpRoundel(ctx,sign*77,364,12.8,22);
    text("V-Power",sign*92,429,65,16);
    shell(sign*92-43,429,10);
  }
  // The two coach lines turn towards the centre below the tub.
  for(const [offset,colour] of [[0,"#f4f0d7"],[3.2,accent]]) {
    ctx.lineWidth=1.26;
    ctx.strokeStyle=colour;
    ctx.beginPath();
    ctx.moveTo(-35,206+offset);ctx.quadraticCurveTo(-34,198+offset,-28,198+offset);
    ctx.lineTo(28,198+offset);ctx.quadraticCurveTo(34,198+offset,35,206+offset);ctx.stroke();
  }
  text("VGW",0,181,47,14);
  ctx.save();
  ctx.translate(0,232);
  ctx.transform(1,0,-.10,.88,0,0);
  ctx.font="italic 900 40px Arial, sans-serif";
  ctx.lineJoin="round";
  ctx.lineWidth=5.8;
  ctx.strokeStyle="#6f1419";
  ctx.strokeText(number,0,0,48);
  ctx.lineWidth=2.1;
  ctx.strokeStyle=accent;
  ctx.strokeText(number,0,0,48);
  ctx.fillStyle="#f4efe7";
  ctx.fillText(number,0,0,48);
  ctx.restore();
  shell(0,282,19.5);
  text("aws",0,312,31,16);
  ctx.lineWidth=.85;
  ctx.strokeStyle=milk;
  ctx.beginPath();ctx.moveTo(-14,319);ctx.quadraticCurveTo(-2,325,12,319);ctx.stroke();
  ctx.lineWidth=.94;
  ctx.beginPath();ctx.arc(-15.6,334.1,2.1,0,Math.PI*2);ctx.stroke();
  shape(milk,[[-18.2,337.1],[-15.6,338.7],[-13,337.1],[-13,338.8],[-15.6,340.4],[-18.2,338.8]]);
  text("Palantir",3,335,30,9);
  rect(milk,-17,343.2,32.3,2.1);
  text("PIRELLI",0,350,34,9.8);
  text("°C",-12.5,364,10,11);
  text("CELSIUS",5,363,23,7);
  shape(milk,[[-1,372],[1,365],[5,375],[3,379],[-4,379],[-6,374],[-3,373],[-2,376]]);
  text("Santander",0,387,32,8);
  rect(accent,-4.1,404,8.2,13.6);
  for(const [i,c] of ["#078653",milk,body].entries())rect(c,-4.1+2.74*i,403,2.75,2);
  shape(black,[[-1,413],[-3,416],[0,415],[1,412],[2,414],[3,411],[2,412],
    [1,409],[2,407],[0,406],[-2,408],[0,408],[0,410],[-3,409],[-1,411]]);
  shape("#2a0710",[[-3,420],[3,420],[2.4,422.7],[-2.4,422.7]]);
  shape("#880c12",[[-2.4,422.7],[2.4,422.7],[0,426]]);
}

// Use a continuous strip over the two shoulders of the halo. The second
// row of the atlas remains exclusively on the two faces of the DRS flap.
export function hoopDecals(ctx,team,number) {
  const {name,halo,body}=team;
  const tools=printTools(ctx,name);
  const {shape,text,shell,dot,rect}=tools;
  if(name==="Ferrari") {
    rect(milk,-29,-32,58,64);
    hpRoundel(ctx,0,-.8,12.55,16.65);
    shell(-75,1,13.6);
    text("SCUDERIA",73,-5,36,8.5);
    text("FERRARI APP",73,6,41,8.4);
    text("aws",-133,-5,31,21);
    ctx.strokeStyle=milk;
    ctx.lineWidth=1.3;
    ctx.beginPath();ctx.moveTo(-149,3);ctx.quadraticCurveTo(-133,14,-118,5);
    ctx.stroke();
    text("RICHARD MILLE",141,1,64,13.2);
    for(const side of [-1,1]) {
      const x=side*(side<0 ? 195 : 203), y=side<0 ? 8 : 1;
      text("Bitdefender",x,y,37,10.5);
      ctx.strokeStyle=milk;
      ctx.beginPath();
      ctx.ellipse(x-22,y,2.55,5.25,0,0,Math.PI*2);
      ctx.lineWidth=.64;
      ctx.stroke();
      text("B",x-22,y,3.4,7);
    }
    return;
  }
  if(name==="McLaren") {
    // The centre insert is narrower than the two curved rails.
    // Keep the mark on the insert and put the wordmark on the rail.
    ctx.fillStyle=black;
    ctx.beginPath();ctx.arc(0,8,13,Math.PI,2*Math.PI);ctx.fill();
    for(const s of [-1,1]) {
      dot(body,s*6.1,2,1.7);
      ctx.save();ctx.translate(s*6.4,-2);ctx.rotate(.47*s);
      rect(black,-1,-9,2,9);
      ctx.restore();
      text("android",s*77,1,64,19,black);
      text("McLaren",s*147,2,58,17);
      text("DP WORLD",s*209,0,50,15);
    }
    return;
  }
  if(name==="Mercedes") {
    rect(team.band,-240,-18,480,3);
    text("INEOS",0,0,36,16);
    for(const s of [-1,1]) {
      text("CROWDSTRIKE",s*97,0,100,15);
      text("AMD",s*180,0,45,16);
    }
    return;
  }
  if(name==="Red Bull") {
    // One small transfer for the two outward-facing shoulders.
    ctx.save();
    ctx.translate(0,-22);ctx.scale(.69,.73);
    ctx.strokeStyle=milk;
    ctx.lineWidth=1.18;
    ctx.stroke(new Path2D("M-9 -7 Q-17 2 -12 5 Q-8 8 -6 3 Q-6 0 -9 -7 Z M-11 0 Q-8 0 -7 4"));
    text("Sui",4,0,18,16);
    ctx.restore();
    // The top shield sits above the centre post, between the two
    // outward turns. Keep the narrow gap around the white outline.
    ctx.save();ctx.translate(0,.8);ctx.scale(.94,.87);
    shape(milk,[[-16,-12],[16,-12],[16,5],[0,16],[-16,5]]);
    rect("#00634c",-15,-11,30,9);
    shape("#bf1222",[[-15,-1],[15,-1],[15,4],[0,14.5],[-15,4]]);
    text("TAG",0,-6,25,9.8);
    text("HEUER",0,3,26,8.3);
    ctx.restore();
    text("ORACLE",-52,-.5,45,16);
    text("telcel",55,1,42,17);
    bybit(ctx,-116,1,44,14);
    text("zoom",114,1,43,18);
    text("ARMOR ALL",-192,1,56,12);
    text("@REDBULLRACING",194,1,89,12);
    return;
  }
  if(name==="Haas") {
    for(const s of [-1,1])text("Palm Angels",s*135,1,62,12,black);
    text("HAAS",0,1,28,12,black);
    return;
  }
  if(name==="AlphaTauri") {
    rect("#1c2639",-255,-32,510,64);
    rect("#ca1e0b",-162,-32,324,36);
    ctx.save();ctx.translate(0,5.75);
    shape("#f7f4f0",[[-38,-13],[-31,-19],[-22,-19],[-16,-13],[-19,-11],[-24,-15],[-32,-15]]);
    shape("#f7f4f0",[[-35,-11],[-29,-12],[-24,-7],[-24,-3],[-28,-4]]);
    text("ORLEN",9,-11,48,14,"#faf7f2");
    ctx.restore();
    text(String(number),0,15,10,8);
    for(const x of [-83,83])text("ALPHATAURI.FASHION",x,15,107,9.0);
    return;
  }
  if(name==="Aston") {
    astonWings(tools,0,-4,36,10);
    for(const s of [-1,1]) {
      ctx.save();ctx.scale(-1,1);
      text("Juniper",s*71,-6,49,20);
      text("NETWORKS",s*71,5,27,5);
      ctx.restore();
      text("BOSS",s*161,0,28,18);
    }
    return;
  }
  const [tip,side,upper]=partners[name];
  const dark=name==="Racing Point";
  const panel=dark ? body : black, ink=dark ? black : milk;
  rect(panel,-66,-32,132,64);
  text(halo,0,0,99,28,ink);
  text(tip,-122,0,78,25,milk,0,1);
  text(side,122,0,84,23,milk,0,1);
  text(upper,205,0,58,20,milk,0,1);
  text(upper,-201,8,50,17,milk,0,1);
}

// Draw the muscular outline and negative space between the legs on
// the side sheet. The cover narrows as it meets the fin. The shoulder
// has more usable height than the legs at the tail of the car.
export function chargingBull(ctx,team) {
  ctx.save();
  ctx.translate(-242,-123);
  ctx.scale(1,.93);
  const outline=new Path2D(
    "M4 3 Q18 0 24 -7 C30 -17 43 -17 56 -13 C65 -12 72 -19 84 -25 "+
    "C93 -31 104 -34 116 -27 Q123 -22 127 -24 L124 -19 L133 -23 "+
    "Q130 -17 134 -15 L141 -11 Q148 -8 146 -15 Q151 -10 145 -6 "+
    "L149 0 L147 3 L140 3 L134 -1 L126 1 L119 -3 L115 -3 "+
    "Q111 1 105 3 L93 8 L99 11 L104 10 L108 13 L102 14 L91 13 "+
    "L85 8 L89 2 L82 2 Q76 3 67 1 Q59 1 51 -1 Q45 4 32 5 "+
    "L29 12 L20 13 L14 11 L9 11 L12 7 L24 8 L27 1 Q30 -2 35 -4 "+
    "Q29 -6 22 0 Q15 4 4 3 Z");
  ctx.fillStyle=team.band;
  ctx.strokeStyle=team.accent;
  ctx.lineWidth=2.2;
  ctx.stroke(outline);
  ctx.fill(outline);
  ctx.fill(new Path2D("M26 -9 Q17 -6 13 -10 Q8 -14 2 -12 Q9 -17 16 -13 Q20 -10 29 -12 Z "+
    "M36 2 L31 8 Q26 14 17 16 L14 19 L23 19 L33 14 L42 3 Z "+
    "M115 -5 Q116 3 125 3 L133 6 L130 11 L126 8 Q115 8 108 1 Z"));
  ctx.fillStyle=team.accent;
  ctx.fill(new Path2D("M119 -19 Q127 -14 129 -17 Q131 -20 137 -20 Q135 -17 134 -14 "+
    "Q125 -10 119 -19 Z M134 -8 L139 -7 L137 -5 Z M98 -19 Q89 -5 98 1 Q85 -4 98 -19 Z "+
    "M48 -11 Q51 -6 47 -3 Q49 -7 43 -10 Z M67 -9 Q75 -6 84 -7 Q76 -3 67 -9 Z "+
    "M117 -13 Q121 -7 125 -6 Q119 -5 117 -13 Z"));
  ctx.restore();
}

// In profile the tall, slanted letters have to clear the top edge of
// the pod inlet. The same outlines fit the much wider rear flap.
export function haasWord(ctx,x,y,w,h,angle=0) {
  ctx.save();
  ctx.translate(x,y);
  ctx.rotate(angle);
  ctx.scale(w/203,h/40);
  ctx.transform(1,0,-.51,1,-92,-20);
  ctx.fillStyle=milk;
  ctx.fill(new Path2D(
    "M8 0 H22 V15 H38 V0 H52 V40 H38 V25 H22 V40 H8 V25 H-7 L-3 15 H8 Z "+
    "M56 40 L66 0 H96 V40 H82 V29 H69 L66 40 Z M72 19 H82 V10 H75 Z "+
    "M100 40 L110 0 H140 V40 H126 V29 H113 L110 40 Z M116 19 H126 V10 H119 Z "+
    "M184 0 V10 H158 V15 H176 Q184 15 184 22 V32 Q184 40 176 40 H144 V30 H170 V25 "+
    "H152 Q144 25 144 18 V8 Q144 0 152 0 Z"),"evenodd");
  ctx.restore();
}

function moneyGram(ctx,x,y,r) {
  ctx.save();
  ctx.translate(x,y);
  ctx.scale(r/20,r/20);
  ctx.fillStyle="#ee171d";
  ctx.beginPath();ctx.arc(0,0,20,0,2*Math.PI);ctx.fill();
  ctx.fillStyle="#fffcf7";
  ctx.fill(new Path2D(
    "M-19 -6 C-16 1 -8 5 1 -2 H-3 Q-8 -3 -5 -7 H9 Q12 -7 12 -4 L11 7 "+
    "Q10 11 6 9 L6 2 C-5 12 -17 8 -19 -6 Z"));
  ctx.restore();
}

// On the red car the engine fairing and the undercut occupy the same
// pixels in side elevation. Give each its own artwork. The inset ends at
// the trailing join of the radiator pod, above the exposed floor.
function maranelloWrap(ctx,{shape,rect,dot,text,shell},{body,accent},number) {
  function badge(x,y,r) {
    dot("#f4eee5",x,y,r);
    hpRoundel(ctx,x,y,r*.797);
  }
  function script(x,y,w,angle) {
    ctx.save();
    ctx.translate(x,y);ctx.rotate(angle);ctx.scale(w/82,w/82);
    ctx.lineCap="round";
    ctx.lineWidth=1.46;
    ctx.strokeStyle="#efefed";
    ctx.stroke(new Path2D(
      "M-39 -5 C-26 -15 -13 -12 -23 -6 L-36 -2 Q-29 4 -27 7 M-29 -8 L-40 6 "+
      "M-17 -1 C-24 -5 -30 10 -20 3 L-16 -1 Q-24 11 -12 1 L-8 -3 "+
      "Q-14 7 -7 2 L-3 -2 C-8 13 -19 15 -13 7 L1 0 "+
      "M5 -6 Q29 -15 20 -7 L8 -1 C36 -4 1 14 2 6 L16 -9 "+
      "M27 -3 C21 -4 15 9 24 2 L29 -3 Q23 8 32 -1 L35 -4 "+
      "L31 3 Q44 -9 40 -1 L38 1 Q39 2 42 0"
    ));
    ctx.restore();
  }
  return {
    side() {
      // A narrow black return along the top of the fin. Most of the
      // upright face below the T-camera remains in red.
      shape(black,[[-338,-127],[-232,-150],[-85,-192],[-49,-199],[-370,-212]]);
      shape(black,[[-298,-76],[-163,-54],[-46,-45],[70,-55],[226,-25],[292,-7],[-299,-8]]);
      shape(milk,[[-310,-83],[-163,-91],[-76,-100],[-52,-105],[-87,-95],[-235,-84]]);
      shape(accent,[[-307,-85],[-163,-93],[-75,-103],[-54,-107],[-80,-100],[-225,-87]]);
    },
    labels(s) {
      badge(-116*s,-134,24.5);
      text("ZCG",-75*s,-156,23,8);
      shell(-78*s,-115,6.4);
      text("aws",-71*s,-131,21,8);
      const turn=-.168*s;
      text(number,-177*s,-123,45,25,"#fffbf3",turn,3,accent);
      text("Santander",-213*s,-98,89,15,milk,-.118*s);
      text("V-Power",-180*s,-78,51,8,milk,-.12*s);
      text("RICHARD MILLE",125*s,-102,56,8);
      text("VISTAJET",139*s,-91,32,5.9);
      text("VGW",100*s,-56,30,10);
      text("PLAY",100*s+25,-56,19,6.3,accent);
      text("aws",212*s,-68,45,12,milk,.105*s);
      badge(117*s,-76,10.2);
      ctx.save();
      ctx.translate(85*s,-99);
      ctx.fillStyle="#ffe30f";
      ctx.fill(new Path2D("M-10 -12 H10 V-1 Q10 8 0 13 Q-10 8 -10 -1Z"));
      rect("#167d52",-10,-12,7,2);
      rect(milk,-3,-12,6,2);
      rect(red,3,-12,7,2);
      ctx.fillStyle="#141415";
      ctx.fill(new Path2D("M-6 -4 L-2 -8 L-1 -6 Q3 -5 0 -2 L5 3 L7 -3 L7 1 L5 5 L2 5 L0 9 L-1 9 L1 4 L-3 0 L-6 3 L-7 1 L-3 -2 L-2 -5 L-5 -3Z"));
      ctx.restore();
      // The white flame is centred behind the outboard turning vane.
      ctx.save();
      ctx.translate(370*s,-54);
      ctx.scale(.94,.94);
      ctx.fillStyle=milk;
      ctx.fill(new Path2D("M1 -23 C-1 -16 15 -8 8 3 C9 -2 -7 -10 -4 -17 C-9 -10 4 -4 2 7 C2 3 -6 -1 -8 -6 C-11 2 -3 6 -4 12 C-5 9 -14 3 -13 -3 C-31 5 -23 20 0 20 C24 20 32 3 12 -3 C13 -10 3 -17 1 -23Z"));
      ctx.restore();
      text("V-Power",-434*s,-144,48,11);
      shell(-434*s-32,-144,6.8);
      text("ZCG",-437*s,-113,38,12);
    },
    pod(s) {
      ctx.save();
      ctx.scale(s,1);
      rect(body,-239,-109,277,74);
      shape(black,[[-242,-59],[-124,-51],[-30,-46],[42,-51],[42,-28],[-242,-28]]);
      for(const [k,colour] of [[0,"#faf1e1"],[-4,accent]]) {
        ctx.beginPath();
        ctx.moveTo(36,-77+k);
        ctx.bezierCurveTo(11,-115+k,-42,-101+k,-90,-90+k);
        ctx.bezierCurveTo(-142,-79+k,-172,-76+k,-230,-61+k);
        ctx.lineWidth=k ? 2.4 : 3.3;
        ctx.strokeStyle=colour;ctx.stroke();
      }
      ctx.restore();
      shell(-25*s,-73,20);
      text("CEVA",-87*s,-76,52,13.2,milk,-.07*s);
      text("LOGISTICS",-87*s,-68,30,3.4,milk,-.07*s);
      text("PERONI",-89*s,-58,33,7.5,milk,-.055*s);
      script(-145*s,-60,53,-.235*s);
      text("VISTAJET",-86*s,-42,40,6.5);
    },
    top(s) {
      shape(black,[[-288,34],[-208,74],[-148,135],[-112,178],[-334,174]]);
      ctx.save();
      ctx.translate(-28,99);
      if(s<0)ctx.scale(-1,1);
      text("Santander",0,0,83,14);
      ctx.restore();
    },
    nose(){maranelloNose(ctx,number,body,accent);}
  };
}

export function drawExhibition(ctx,layout,team,number) {
  const {name,body,band,accent,ink,engine,pod,wing,nose}=team;
  const tools=printTools(ctx,name);
  const {shape,rect,dot,text,shell}=tools;
  const print=name==="Ferrari" ? maranelloWrap(ctx,tools,team,number) : seasonPrint(ctx,tools,team,number);
  const [endplate,lower,upper,sill,scoop,mirror]=partners[name];
  const papaya=name==="McLaren";
  function silverStar(x,y,r,colour,circle=false) {
    ctx.save();
    ctx.translate(x,y);
    for(let i=0;i<3;i++) {
      shape(colour,[[0,-r],[.15*r,.06*r],[0,.15*r],[-.14*r,.06*r]]);
      ctx.rotate(Math.PI*2/3);
    }
    if(circle) {
      ctx.lineWidth=r*.085;ctx.strokeStyle=colour;
      ctx.beginPath();ctx.arc(0,0,r,0,Math.PI*2);ctx.stroke();
    }
    ctx.restore();
  }
  function amg(x,y,w) {
    ctx.save();ctx.translate(x,y);ctx.scale(w/53,w/53);
    for(let i=0;i<5;i++) {
      const px=-23+i*3.2;
      shape(milk,[[px,-4],[px-4,4],[px-2,4],[px+1.9,-4]]);
    }
    ctx.transform(1,0,-.18,1,0,0);
    text("AMG",9,.4,33,12);
    ctx.restore();
  }
  const merc=name==="Mercedes", alloy="#ccd0d8";
  const haas=name==="Haas";
  if(name==="Red Bull") {
    rect(body,652,0,256,40);
    ctx.save();
    ctx.translate(780,18);
    ctx.fillStyle=accent;
    ctx.beginPath();ctx.ellipse(0,0,34,9.4,0,0,Math.PI*2);ctx.fill();
    text("RAUCH",0,0,57,13.2,"#a80e17");
    ctx.restore();
  } else if(papaya || name==="Aston") {
    // The mirror housings use the spare strip above the right elevation.
    rect("#1d1e25",652,0,256,40);
    if(!papaya)text("BOSS",780,20,104,30,milk);
  }
  // Inside of the front wing. Leave carbon around the partner mark.
  rect(black,106,0,188,40);
  if(name==="Ferrari") {
    text("aws",191,14.5,47,8.8);
    ctx.strokeStyle=milk;
    ctx.lineWidth=.75;
    ctx.beginPath();ctx.moveTo(170,18);ctx.quadraticCurveTo(186,23.3,211,18.2);ctx.stroke();
    shape(milk,[[207,17.7],[214,17.3],[211,19.9],[211,18.2]]);
  } else if(papaya) {
    // The endplate sheet packs the vertical axis more tightly.
    ctx.save();ctx.translate(170,19.5);ctx.scale(.5,.19);
    ctx.strokeStyle=milk;ctx.lineWidth=4.2;ctx.lineJoin="round";
    ctx.stroke(new Path2D("M0 13L14-13H20L18 13H24L31-13H40L38 13H46L53-13H62L60 13H75L82-13H93L92 13H98L105-13H110L112 13H117L124-13"));
    ctx.restore();
  } else if(merc) {
    rect("#890e23",163,13,69,11);
    text("INEOS",198,19.2,51,10,milk);
  } else text(nose,200,19,54,11,milk,0,.3);
  const noseInk=milk;
  for(const side of [1,-1]) {
    ctx.save();
    ctx.translate(layout.ox+layout.sc*(side>0 ? -layout.x0 : layout.x1),
      (side>0 ? layout.right : layout.left)+layout.sc*layout.y1);
    ctx.save();
    ctx.scale(side,1);
    // The base vinyl covers both secondary mask colours but leaves every
    // exposed carbon panel, tyre and material boundary to the model.
    rect(body,-504,-225,982,234);
    shape(black,[[-502,-114],[-258,-61],[-57,-49],[36,-55],[338,-17],[460,3],[-504,8]]);
    if(print)print.side();
    else if(merc) {
      // The turquoise stripe runs along the upper lip of the black pod
      // and follows the silver spine as it descends towards the nose.
      shape(band,[[-259,-64],[-126,-72],[-35,-81],[50,-91],[120,-103],[226,-87],[375,-55],
        [278,-80],[106,-114],[42,-102],[-19,-90],[-129,-77]]);
      shape(alloy,[[31,-152],[206,-138],[332,-72],[203,-96],[105,-112],[42,-108]]);
      shape(milk,[[140,-106],[256,-90],[286,-83],[167,-99]]);
      // A red sleeve runs around the upper inlet and fades towards
      // the fin. Leave the lower return and retaining band exposed.
      const sleeve=ctx.createLinearGradient(-87,0,-165,0);
      sleeve.addColorStop(0,"#c90e26");
      sleeve.addColorStop(.45,accent);
      sleeve.addColorStop(1,"#301c27");
      shape(sleeve,[[-164,-176],[-41,-197],[-41,-146],[-87,-147],[-155,-146]]);
      shape("#19181b",[[-74,-193],[-70,-191],[-66,-146],[-70,-147]]);
      rect("#16151d",337,-78,120,78);
      rect(band,339,-53.2,117,1.5);
      shape(band,[[341,-25],[398,-17],[435,-23],[386,-14]]);
      // Stagger the large stars on the cover. Reduce them near the fin.
      for(const [height,row,radius] of [[-91,[-286,-246,-206,-166],17.6],
          [-111,[-265,-225,-185],17.2],[-132,[-243,-203,-164],15.3]]) {
        for(const u of row)silverStar(u,height-.135*(u+204),radius,height===-91 ? "#9296a0" : "#e0e3e8");
      }
      silverStar(-86,-137,5.7,"#f11b31");
      // The cooling louvres lie aft of the name strip.
      for(let j=0;j<4;j++){
        const u=-138-7*j, y=-129+1.15*j;
        shape("#16171d",[[u+2,y],[u-5,y+1],[u-10,y+24],[u-1,y+24]]);
        const vane=ctx.createLinearGradient(u,y,u-7,y+1.5);
        vane.addColorStop(0,"#353538");
        vane.addColorStop(.49,"#5f5c58");
        vane.addColorStop(1,"#3c3a38");
        shape(vane,[[u+2,y],[u-4,y+2],[u-8,y+23],[u-2,y+24]]);
      }
    } else if(name==="Red Bull") {
      dot(accent,-123,-150,42);
      shape(accent,[[-152,-183],[-99,-192],[-46,-191],[-45,-113],[-104,-120]]);
      shape(accent,[[277,-69],[336,-41],[336,-31],[304,-32],[280,-53]]);
      shape(band,[[-246,-63],[-98,-54],[21,-59],[-50,-50],[-180,-54]]);
      shape(band,[[252,-67],[324,-54],[305,-50],[310,-39],[289,-49]]);
      chargingBull(ctx,team);
    } else if(papaya) {
      // Carbon tub and upper intake, with the papaya stripe wrapping
      // from the airbox to the tail and around the sidepod lip.
      rect(black,-391,-214,512,199);
      shape(body,[[-238,-161],[-175,-191],[-60,-193],[-65,-149],[-134,-151]]);
      shape(body,[[-320,-142],[-204,-121],[-161,-76],[-196,-48],[-345,-68]]);
      shape(black,[[-333,-142],[-288,-147],[-270,-116],[-305,-96]]);
      shape(body,[[115,-175],[394,-127],[426,-41],[215,-84],[118,-103]]);
      shape(black,[[62,-103],[126,-99],[321,-55],[342,-26],[-43,-20]]);
      shape(body,[[-42,-141],[62,-133],[146,-131],[283,-83],[126,-103],[57,-108],[-40,-123]]);
    } else if(haas) {
      // The intake, tub and flank are black underneath the white scuttle.
      shape(milk,[[-71,-137],[128,-132],[285,-87],[92,-113],[-66,-120]]);
      shape("#696970",[[-193,-46],[-68,-48],[93,-75],[268,-69],[90,-71],[-67,-45]]);
      shape(milk,[[-338,-126],[-225,-148],[-98,-182],[-156,-160],[-298,-125]]);
      rect(milk,349,-72,111,49);
      shape(red,[[349,-31],[412,-20],[459,-23],[455,-17],[399,-18]]);
    }
    rect(black,-500,-206,101,134);
    if(papaya) {
      rect(black,329,-89,140,84);
      shape(body,[[330,-94],[390,-82],[416,-51],[399,-38],[368,-30],[342,-20]]);
      rect(accent,342,-19,74,3);
    }
    if(name==="Ferrari") {
      rect(black,332,-99,141,95);
      ctx.fillStyle=body;
      ctx.fill(new Path2D("M336 -80 L365 -80 C399 -78 401 -63 418 -46 Q428 -36 429 -32 L336 -32Z"));
    }
    if(!haas && !merc && !print && !papaya)shape(name==="Red Bull" ? body : band,[[345,-32],[433,-44],[461,-20],[455,-6],[351,-12]]);
    // Two removable body panels with flush hex fasteners.
    for(const [x,y] of [[-220,-103],[-62,-128],[163,-103],[285,-77]]) {
      ctx.strokeStyle="rgba(8,11,16,.44)";
      ctx.lineWidth=0.56;
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x-11,y+44);ctx.stroke();
      for(let i=1;i<4;i++) {
        dot(black,x-i*2.75,y+i*11,1.4);
        dot("#bbc1c4",x-i*2.75-0.28,y+i*11-0.3,0.83);
      }
    }
    ctx.restore();
    const x=side;
    // Part of the projected side view is high above the front axle.
    // It fits the outboard pod skin, which overlaps the engine cover
    // in profile. Copy the paint before printing either set of logos.
    const scale=ctx.canvas.width/layout.size;
    const origin=layout.ox+layout.sc*(side>0 ? -layout.x0 : layout.x1);
    const row=(side>0 ? layout.right : layout.left)+layout.sc*layout.y1;
    const inset=layout.pod;
    const srcX=side>0 ? inset.x : -inset.x-inset.width;
    ctx.drawImage(ctx.canvas,(origin+srcX)*scale,(row+inset.y)*scale,inset.width*scale,inset.height*scale,
                  srcX+inset.dx*side,inset.y+inset.dy,inset.width,inset.height);
    if(print) {
      print.labels(x);
      ctx.save();ctx.translate(inset.dx*x,inset.dy);
      print.pod(x);
      ctx.restore();
      ctx.restore();
      continue;
    }
    if(name==="Red Bull") {
      text(number,-245*x,-101,23,21,milk,-.13*x,1.4);
      text("Red Bull",-141*x,-95,73,14,band,-.11*x,1.2);
      text("HONDA",-242*x,-79,54,11,milk,-.16*x);
    } else if(haas) {
      moneyGram(ctx,-109*x,-147,22);
      text(number,-257*x,-90,33,26);
      text(engine,-192*x,-128,106,19,milk,-.22*x);
    } else if(merc) {
      text("INEOS",-110*x,-163,61,18);
      text("SOLERA",-126*x,-139,37,8.2,milk,-.062*x);
      for(const j of [-1,1]) {
        for(let i=-2;i<=2;i++) {
          const w=7-2.48*Math.abs(i);
          rect(milk,-126*x+22.4*j-w/2,-139.5+1.37*j*x+i*1.55,w,1.06);
        }
      }
      text("TeamViewer",-102*x+5.6,-119,55,12,milk,-.014*x);
      rect(milk,-102*x-33,-124,9.5,9.5);
      dot("#343844",-102*x-28.25,-119.25,3.33);
      rect(milk,-102*x-31,-120,5.5,1.3);
    } else if(!papaya)text(number,-96*x,-128,43,29,milk,-.11*x,2.1);
    if(papaya) {
      ctx.save();
      ctx.translate(-136*x,-132);
      ctx.rotate(-.13*x);
      text(engine,3,0,126,26);
      for(const [i,colour] of ["#4387e8","#ed391f","#fac55a","#4ac45e"].entries()) {
        ctx.beginPath();
        ctx.strokeStyle=colour;
        ctx.lineWidth=2.64;
        ctx.arc(10,.7,7.1,i*Math.PI/2,(i+1)*Math.PI/2);
        ctx.stroke();
      }
      ctx.restore();
      wokingBadge(ctx,tools,-108*x,-163,45,-.09*x);
      // A strip of exposed weave separates the two removable panels.
      for(let i=0;i<10;i++) {
        const y=-110+.74*(i-5);
        const u=(-99-8*i)*x;
        ctx.save();
        ctx.translate(u,y);
        ctx.scale(x,1);
        shape("#343437",[[-3.8,-4.9],[.8,-5.4],[4,-2],[3.2,5.1],[-4,5]]);
        shape("#747373",[[-3.8,-4.9],[.8,-5.4],[4,-2],[.4,-4],[-3.8,-4]]);
        ctx.restore();
      }
      text(number,-241*x,-87,27,21,milk,-.12*x,1.4);
      text("DELL",-241*x,-65,24,9,black,-.06*x);
      text("Technologies",-271*x,-63,32,6,black,-.06*x);
    } else if(!haas && !merc && name!=="Red Bull")text(engine,-171*x,-114,100,18,milk,-.19*x,.7);
    ctx.save();
    ctx.translate(inset.dx*x,inset.dy);
    if(papaya) {
      ctx.save(); ctx.scale(x,1);
      shape(body,[[-49,-106],[43,-108],[32,-89],[-15,-75],[-43,-83]]);
      shape(body,[[-123,-98],[-171,-96],[-231,-58],[-169,-47],[-148,-52]]);
      ctx.restore();
      wokingBadge(ctx,tools,-6*x,-94,54,-.068*x);
      tileWord(ctx,-88*x,-76,9.55,milk,-.064*x);
    } else if(name==="Red Bull") {
      text(pod,-78*x,-77,141,35,ink,-.078*x,1.3,milk);
    } else if(haas) {
      haasWord(ctx,-67*x,-76,172,38,-.103*x);
    } else if(merc) {
      text(pod,-46*x,-80,154,28,black,-.056*x,3.4);
      text(pod,-46*x-1.3,-78.9,154,28,band,-.056*x);
      text(pod,-46*x,-80,154,28,ink,-.056*x);
      text("TeamViewer",-155*x,-42,62,10,milk,-.15*x);
    } else {
      text(pod,-56*x,-77,154,32,ink,-.075*x);
    }
    if(papaya) {
      text("cadence",-181*x,-75,41,9,black,-.15*x);
      rect("#e7a321",24*x-18,-40,36,8);
      text(sill,24*x,-36,34,9,black);
    } else if(name==="Red Bull") {
      text(nose,-155*x,-54,38,9);
      text("HRC",-73*x,-49,33,7);
    } else if(!haas && !merc) {
      text(nose,-180*x,-62,50,11,milk,-0.16*x,0.98);
      text(sill,-164*x,-46,41,10,milk);
      text(team.name,-87*x,-42,59,7.6,milk);
    }
    ctx.restore();
    if(merc) {
      text("Snapdragon",-446*x,-146,57,11);
      ctx.save();
      ctx.translate(-430*x,-120);
      ctx.scale(x,1);
      ctx.strokeStyle=band;
      ctx.lineWidth=2.1;
      ctx.stroke(new Path2D("M-7 -14 L9 2 A10 10 0 1 1 -7 -1Z"));
      dot(band,-.4,5.1,4.3);
      ctx.restore();
      text("AMD",21*x,-116,26,9);
      text("Signify",104*x,-54,53,14);
      amg(121*x,-97,53);
      text("Einhell",241*x,-81,37,10,milk,.12*x);
      text("IWC",392*x,-38.6,42,16);
      text("S C H A F F H A U S E N",392*x,-31,41,4);
      ctx.restore();
      continue;
    }
    if(haas) {
      rect(milk,-443*x-46,-162,89,63);
      text("PLAY’n GO",-443*x,-119,66,13,black);
      rect(red,6*x-16,-121,32,8);
      text("CHIPOTLE",6*x,-117,29,7);
      text(scoop,74*x,-53,52,10);
      text("Haas",387*x,-43,41,13,red);
      ctx.restore();
      continue;
    }
    text(endplate,-443*x,-114,56,papaya ? 11 : 13,milk,0,.5);
    text(lower,-443*x,-137,47,10);
    text(upper,-443*x,-158,55,10);
    if(papaya) {
      text(mirror,103*x,-92,56,8);
      text(nose,102*x,-82,47,8);
      text("Jack Daniel's",237*x,-90,51,9,black,.15*x);
      wokingBadge(ctx,tools,371*x,-57,37,-.14*x,true);
    } else if(name==="Red Bull") {
      text("ROKT",23*x,-128,32,9);
      bybit(ctx,100*x,-93,44,11);
      text("telcel",100*x,-81,34,8);
      text("Claro",390*x,-53,42,12);
      ctx.save();
      ctx.translate(82*x,-47);
      ctx.fillStyle=accent;
      ctx.beginPath();ctx.ellipse(0,0,20,8,0,0,Math.PI*2);ctx.fill();
      text("RAUCH",0,0,33,8,black);
      ctx.restore();
    } else {
      text(scoop,33*x,-105,41,9,noseInk,-.01*x,.55);
      text(mirror,133*x,-79,45,8.7,noseInk,.05*x);
      text(nose,207*x,-68,50,12,noseInk,.095*x);
      text(nose,389*x,-40,43,10,milk,0,.42);
    }
    ctx.restore();
  }
  ctx.save();
  ctx.translate(layout.ox-layout.x0*layout.sc,layout.top-layout.z0*layout.sc);
  rect(body,-504,-207,981,414);
  for(const sign of [1,-1]) {
    ctx.save();
    ctx.scale(1,sign);
    rect(black,-155,88,76,32);
    rect(black,355,papaya ? 34 : 61,101,152);
    rect(black,-503,0,99,197);
    if(print) {
      print.top(sign);
      ctx.restore();
      continue;
    }
    if(merc) {
      // The top view wraps continuously around the scuttle and tapers
      // down to the nose cap. Keep the entire front wing exposed.
      shape(band,[[35,0],[60,43],[125,52],[231,36],[302,26],[403,15],[419,0]]);
      shape(alloy,[[36,0],[53,34],[117,44],[185,32],[236,25],[326,18],[413,13],[420,0]]);
      shape(black,[[302,27],[329,23],[416,15],[446,27],[453,94],[325,101]]);
      shape(band,[[-202,41],[-48,62],[52,85],[17,81],[-195,44]]);
      rect(accent,-148,0,96,26);
      ctx.restore();
      rect("#15151a",-64,sign===1 ? 0 : -27,4,27);
      text("Akkodis",-16,sign*95,63,14,milk,sign<0 ? Math.PI : 0);
      continue;
    }
    if(haas) {
      shape(milk,[[-56,0],[-55,57],[98,55],[172,31],[191,0]]);
      shape(milk,[[-280,28],[-87,32],[-68,25],[-65,27],[-96,36]]);
      ctx.restore();
      text(upper,36,sign*92,51,11,milk,sign<0 ? 0 : Math.PI);
      continue;
    }
    shape(band,[[-320,81],[-186,126],[-73,130],[52,110],[8,138],[-164,159],[-314,115]]);
    if(name!=="Red Bull")shape(name==="Ferrari" ? "#a2081a" : accent,
      [[129,43],[212,35],[403,15],[357,24],[247,37],[137,51]]);
    shape(body,[[370,197],[387,168],[441,155],[455,193]]);
    if(name==="Red Bull") {
      shape(accent,[[-147,0],[-85,30],[-55,34],[-53,0]]);
      shape(accent,[[299,13],[391,8],[420,16],[332,19],[305,24]]);
      shape(band,[[265,36],[302,22],[329,17],[299,32],[281,32]]);
    }
    if(papaya) {
      shape(black,[[-348,50],[-187,38],[-109,18],[97,44],[176,56],
        [221,87],[67,204],[-139,192],[-229,105]]);
      shape(body,[[-267,66],[-152,65],[-176,106],[-233,153]]);
      shape(black,[[-96,0],[92,0],[127,39],[-109,36]]);
    }
    ctx.restore();
    if(papaya) {
      ctx.save();ctx.translate(-37,sign*101);if(sign>0)ctx.rotate(Math.PI);
      bridgeMark(ctx,text,0,0,58,0);
      ctx.restore();
    }
    else text(engine,-21,sign*101,104,18,noseInk,sign<0 ? Math.PI : 0,0.7);
    text(nose,39,sign*56,32,9,noseInk,sign<0 ? 0 : Math.PI);
  }
  if(name==="Ferrari") {
    rect(black,320,-207,144,414);
    shape(body,[[320,-36],[352,-30],[418,-27],[458,-22],[458,22],[418,27],[352,30],[320,36]]);
    rect(black,-506,-198,102,396);
    // The moving flap has its own sheet. The red lower element and
    // the two thin arcs follow the leading edge of the mainplane.
    rect(body,-473,-106,61,212);
    for(const sign of [-1,1]) {
      ctx.save();
      ctx.scale(1,sign);
      shape(black,[[-479,0],[-468,0],[-465,42],[-458,91],[-458,107],[-479,107]]);
      shape(milk,[[-465,0],[-463,0],[-460,42],[-453,95],[-455,95],[-462,42]]);
      shape(accent,[[-462,0],[-460,0],[-457,42],[-450,95],[-452,95],[-459,42]]);
      ctx.restore();
    }
  }
  ctx.rotate(-Math.PI/2);
  if(print)print.nose();
  else if(papaya)wokingNose(ctx,tools,team,number);
  else if(name==="Red Bull") {
    rect(black,-190,336,380,132);
    shape(accent,[[-33,299],[-24,381],[-18,426],[18,426],[24,381],[33,299]]);
    shape(body,[[-37,290],[-27,325],[-14,320],[0,322],[14,320],[27,325],[37,290]]);
    rect(milk,-20,181,40,9);
    text("Red Bull",0,186,33,8,band);
    if(+number===1)shape(band,[[-17,218],[10,218],[10,248],[-7,248],[-7,227],[-17,227]]);
    else text(number,0,233,47,38,band,0,1.7);
    text("VISA",0,258,42,13);
    text("CDW",-1,268,30,10);
    ctx.strokeStyle=milk;
    ctx.lineWidth=1;
    ctx.beginPath();ctx.ellipse(0,268,18,4.5,0,-1.24,2.94);ctx.stroke();
    text("zoom",0,278,37,12);
    shape(milk,[[-17,291],[-10,283],[-4,291],[-10,287]]);
    text("ARCTIC",7,286,22,5.8);
    text("WOLF",7,290,19,5.5);
    text("Pirelli",0,296,35,8);
    text("Infinitum",0,304,36,7);
    text("Mobil 1",0,314,40,11);
    text("HRC",0,391,16,7,black);
    ctx.fillStyle=black;
    ctx.beginPath();ctx.ellipse(0,410,5,2.2,0,0,Math.PI*2);ctx.fill();
    for(const sign of [-1,1]) {
      const x=sign*109;
      ctx.save();
      ctx.scale(sign,1);
      shape(band,[[7,325],[18,319],[31,315],[27,350],[20,338]]);
      shape(accent,[[17,325],[22,324],[25,327]]);
      ctx.restore();
      bybit(ctx,x,365,106,33);
      rect(band,x-46,394,92,2);
      rect(band,x-62,414,124,2);
    }
  } else if(merc) {
    text(upper,0,179,45,12,black);
    text(number,0,226,52,38,+number===44 ? "#e8f735" : "#00b8e9",0,4.4);
    dot(milk,0,273,14);
    dot("#049a98",0,273,12);
    dot(alloy,0,273,4.5);
    shape("#049a98",[[1,265],[15,257],[9,274]]);
    text("PETRONAS",0,299,36,9,black);
    text("AMD",0,317,30,10,black);
    text("IWC",0,343,25,11,black);
    text("CROWDSTRIKE",0,362,29,6,black);
    silverStar(0,394,12.4,black,true);
    for(const sign of [-1,1]) {
      const x=sign*112;
      text("PETRONAS",x,352,88,15);
      text("SYNTIUM",x,377,80,16);
      text("TeamViewer",x,426,85,14);
      rect(band,x-36,436,72,1.7);
    }
  } else if(haas) {
    // The red upper foils and white nose share a plan projection.
    // Keep enough black either side of the cone for the inboard slots.
    rect(black,-195,316,390,148);
    for(const sign of [-1,1]) {
      ctx.save();ctx.scale(sign,1);
      shape(red,[[40,339],[191,339],[191,438],[52,438],[35,420]]);
      shape(milk,[[33,168],[44,165],[30,270],[25,344],[19,401],[17,311]]);
      shape(red,[[24,250],[29,240],[22,367],[18,404],[16,404]]);
      ctx.restore();
      text(sign<0 ? "Money" : "Gram",sign*109,377,121,25);
    }
    moneyGram(ctx,0,190,15);
    text(engine,0,213,58,10);
    text(number,0,243,56,42);
    rect(red,-16,266,32,23);
    haasWord(ctx,0,277,31,11);
    for(const [label,y] of [["Pirelli",310],["CHIPOTLE",335],["PLAY'n GO",362]])text(label,0,y,36,10);
    shape(milk,[[-22,386],[0,390],[22,386],[16,416],[11,421],[-11,421],[-16,416]]);
    text("H",0,404,15,16,red);
  } else {
    text(number,0,254,48,45,noseInk,0,1.5);
    text(upper,0,294,43,10,noseInk);
    text(nose,0,206,49,14,noseInk);
    text(team.halo,0,164,58,12,noseInk);
    text(pod,0,318,36,12,noseInk);
    text(endplate,0,343,39,12,noseInk);
    text(sill,0,367,32,9,noseInk);
    text(lower,0,390,32,8,noseInk);
    for(const sign of [-1,1]) {
      text(wing,sign*118,426,104,18);
      text(mirror,sign*119,376,79,14);
    }
  }
  ctx.restore();
}
