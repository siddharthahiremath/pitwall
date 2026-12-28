// Circuit spectators. One instanced draw per seating block, with a coarse
// mesh for wide angles. Local +Z looks towards the track. Distances in m.
import * as THREE from "three";
import { grandstandDetails } from "./grandstand.js";

const TROUSERS=0, SHIRT=1, SKIN=2, SHOE=3, CAP=4, HAIR=5, PEAK=6, PHONE=7,
  TRIM=8, CHAIR=9, SLEEVE=10, SHADES=11, EAR=12, CUFF=13, FINGER=14;
const LEGS=0, CHEST=1, HEAD=2, UPPER=3, LOWER=4;

// Sweep elliptical cross sections around each limb. The per-vertex tags
// identify material, joint and baked shelter from adjacent body parts.
export function spectatorMesh(standing, detailed, distant=false, compact=false) {
  const position=[], tags=[], index=[];
  const sides = detailed ? 10 : 5;
  function ring(role,joint,sections,n=sides) {
    const first = position.length/3;
    for (let j=0;j<sections.length;j++) {
      const [x,y,z,w,d,shade=1] = sections[j];
      for (let i=0;i<n;i++) {
        const t = Math.PI*2*(i+0.5)/n;
        position.push(x+w*Math.sin(t),y,z+d*Math.cos(t));
        tags.push(role,joint,shade);
        if (j) {
          const a = first+(j-1)*n+i, b = first+(j-1)*n+(i+1)%n;
          index.push(a,b,a+n, b,b+n,a+n);
        }
      }
    }
    const last = first+(sections.length-1)*n;
    for(let i=1; i<n-1; i++) index.push(first,first+i+1,first+i,last,last+i,last+i+1);
  }
  function block(role, joint, x,y,z,w,h,d,ao=1) {
    if(distant) {
      // Closed triangular sections still shade from the side and back.
      // They need six vertices per joint, including the cap and coat.
      ring(role,joint,[[x,y-h/2,z,w*0.56,d*0.62,ao*0.78],
        [x,y+h/2,z,w*0.56,d*0.62,ao]],3);
      return;
    }
    // A four-sided ring has its corners at 45 degrees.
    const a=w*Math.SQRT1_2, b=d*Math.SQRT1_2;
    ring(role,joint,[[x,y-h/2,z,a,b,ao*0.78],[x,y+h/2,z,a,b,ao]],4);
  }

  const lift = standing ? 0.39 : 0;
  if (compact) {
    // Four pixels per metre. Fill out the shoulders to include both
    // sleeves and share the head's top ring with its cap. Closed sides
    // still work from the rear, including overhead and reflected views.
    ring(TROUSERS,LEGS,[[0,0,standing?0:0.26,0.19,0.14,0.46],
      [0,0.55+lift,standing?0:0.15,0.21,standing?0.14:0.29,0.69]],3);
    ring(SHIRT,CHEST,[[0,0.49+lift,0.03,0.24,0.15,0.67],[0,1.036+lift,0.03,0.315,0.18]],3);
    ring(SKIN,HEAD,[[0,1.016+lift,0.074,0.101,0.115,0.67],[0,1.27+lift,0.077,0.114,0.13]],3);
    for(let i=tags.length-9;i<tags.length;i+=3) tags[i]=CAP;
    return geometry();
  }
  if (distant) {
    // Below ten pixels keep the same seat assignment, colours, turning
    // heads and waving arms. Fingers and accessories no longer resolve.
    if (!standing) block(CHAIR,LEGS,0,0.64,-0.14,0.48,0.54,0.09);
    block(TROUSERS,LEGS,0,0.26+lift*0.5,standing?0:0.21,0.35,0.53+lift,standing?0.22:0.43,0.68);
    block(SHIRT,CHEST,0,0.774+lift,0.03,0.42,0.52,0.25);
    block(SKIN,HEAD,0,1.125+lift,0.074,0.181,0.211,0.19);
    block(CAP,HEAD,0,1.225+lift,0.077,0.204,0.084,0.215);
    for(const side of [-1,1]) {
      block(SLEEVE,UPPER,side*0.24,0.84+lift,0.048,0.104,0.32,0.102);
      block(SKIN,LOWER,side*0.24,0.52+lift,0.058,0.087,0.36,0.087);
    }
    return geometry();
  }
  if (!standing) {
    if (detailed) {
      ring(CHAIR,LEGS,[[0,0.43,-0.1,0.207,0.046,0.33],[0,0.81,-0.179,0.246,0.047,0.83],
        [0,0.91,-0.185,0.232,0.042],[0,0.936,-0.185,0.18,0.031]]);
    } else block(CHAIR,LEGS,0,0.69,-0.145,0.48,0.53,0.065);
    block(CHAIR,LEGS,0,0.42,0.05,0.46,0.084,0.39,0.55);
    if (detailed) block(CHAIR,LEGS,0,0.20,-0.08,0.095,0.4,0.08,0.26);
  }
  for (const side of [-1,1]) {
    const x=side*0.105, z=standing ? 0 : 0.36;
    if (detailed) {
      ring(SHOE,LEGS,[[x,0.009,z+0.055,0.062,0.139,0.47],[x,0.057,z+0.055,0.063,0.135,0.8],
        [x,0.112,z,0.054,0.073,0.62]]);
      ring(TROUSERS,LEGS,[
        [x,0.085,z,0.058,0.061,0.46], [x,0.275,z-0.013,0.074,0.084,0.71],
        [x,0.44,z-0.012,0.077,0.092,0.75],[x,0.513,z,0.089,0.086,0.88],
        ...(standing ? [[x,0.92,0,0.11,0.126,0.44]] :
          [[x,0.565,0.308,0.096,0.109,0.91],[x,0.592,0.258,0.081,0.124,0.83]])
      ],8);
      if (!standing) ring(TROUSERS,LEGS,[[x,0.449,0.132,0.091,0.229,0.45],
        [x,0.528,0.142,0.112,0.265,0.75],[x,0.615,0.117,0.088,0.21,0.78]]);
    } else {
      block(TROUSERS,LEGS,x,standing?0.45:0.27,z,0.16,standing?0.9:0.54,0.17,0.7);
      if (!standing) block(TROUSERS,LEGS,x,0.51,0.17,0.19,0.15,0.44,0.6);
    }
  }
  function torso(role,joint,sections,n=sides) {
    ring(role,joint,sections.map(([x,y,...rest])=>[x,y+lift,...rest]),n);
  }
  torso(SHIRT,CHEST,[
    [0,0.50,0.018,0.185,0.128,0.44], [0,0.59,0.032,0.2,0.15,0.64],
    ...(detailed ? [[0,0.633,0.034,0.194,0.138,0.60],[0,0.689,0.042,0.205,0.151,0.86],
      [0,0.77,0.052,0.192,0.142,0.8]] : []),
    [0,0.885,0.061,0.209,0.153,0.94], [0,0.957,0.064,0.221,0.137,1.0],
    ...(detailed ? [[0,0.994,0.058,0.202,0.124,0.94]] : []),
    [0,1.045,0.068,0.095,0.082,0.63]
  ]);
  if (detailed) {
    torso(TRIM,CHEST,[[0,1.024,0.066,0.121,0.093,0.74],[0,1.047,0.074,0.105,0.081,0.8]]);
    torso(SKIN,HEAD,[[0,1.007,0.069,0.069,0.068,0.54],[0,1.128,0.076,0.057,0.061,0.58]]);
  }
  // The face projects forward from the neck. Angle the jaw into the
  // chin and shape the crown independently of hats and ear protection.
  torso(SKIN,HEAD,[
    [0,1.078,0.114,0.048,0.077,0.67],
    ...(detailed ? [[0,1.094,0.113,0.064,0.096,0.83]]:[]), [0,1.114,0.114,0.074,0.101,0.86],
    ...(detailed ? [[0,1.159,0.099,0.087,0.115,0.95],[0,1.19,0.095,0.088,0.115,0.91],
      [0,1.208,0.092,0.088,0.121,0.96]] : []),
    [0,1.232,0.09,0.089,0.122,0.94], [0,1.273,0.08,0.062,0.083,0.96]
  ],detailed?14:5);
  if (detailed) {
    torso(SKIN,HEAD,[[0,1.148,0.207,0.014,0.013,0.69],[0,1.159,0.213,0.018,0.017,0.97],
      [0,1.204,0.205,0.012,0.011,0.97]],6);
    torso(HAIR,HEAD,[[0,1.104,0.036,0.089,0.073,0.58],[0,1.154,0.045,0.096,0.085,0.72],
      [0,1.211,0.055,0.101,0.103,0.89],
      [0,1.256,0.062,0.098,0.107,0.96]]);
    block(SHADES,HEAD,0,1.193+lift,0.211,0.035,0.009,0.012);
    for (const side of [-1,1]) {
      torso(SHADES,HEAD,[[side*0.044,1.168,0.204,0.024,0.009],[side*0.043,1.18,0.205,0.035,0.012],
        [side*0.043,1.202,0.206,0.035,0.013]],6);
      block(SHADES,HEAD,side*0.086,1.197+lift,0.144,0.011,0.01,0.123);
      torso(SKIN,HEAD,[[side*0.088,1.143,0.085,0.014,0.02,0.7],[side*0.09,1.194,0.081,0.018,0.022]],5);
      block(EAR,HEAD,side*0.101,1.175+lift,0.078,0.045,0.091,0.071);
    }
  }
  torso(CAP,HEAD,[[0,1.226,0.086,0.102,0.133,0.74],
    ...(detailed?[[0,1.262,0.088,0.1,0.128,0.93]]:[]),
    [0,1.301,0.081,0.084,0.105],[0,1.324,0.08,0.042,0.061]]);
  if (detailed) torso(PEAK,HEAD,[[0,1.222,0.212,0.092,0.074,0.54],[0,1.231,0.21,0.095,0.075,0.95]]);
  else block(PEAK,HEAD,0,1.233+lift,0.215,0.18,0.017,0.121);
  // Straight arms in the bind pose. Elbows, wrists and phones are
  // articulated together in the vertex shader.
  for (const s of [-1,1]) {
    const x=s*0.206;
    torso(SHIRT,UPPER,[[x,0.746,0.062,0.062,0.074,0.76],
      ...(detailed ? [[x,0.80,0.062,0.069,0.078,0.93],[x,0.842,0.061,0.065,0.078,0.85]] : []),
      [x,0.938,0.065,0.073,0.084,1],[x*0.93,0.99,0.064,0.044,0.054,0.96]],detailed?8:4);
    torso(SLEEVE,UPPER,[[x,0.676,0.063,0.055,0.059,0.75],[x,0.764,0.062,0.063,0.071,0.83]],5);
    torso(SLEEVE,LOWER,[[x,0.432,0.064,0.033,0.037,0.87],
      ...(detailed ? [[x,0.588,0.061,0.055,0.059,0.97]]:[]),
      [x,0.702,0.064,0.057,0.063,0.79]],detailed?7:4);
    if (detailed) {
      torso(CUFF,LOWER,[[x,0.421,0.064,0.034,0.037],[x,0.447,0.064,0.036,0.042]],7);
      torso(SKIN,LOWER,[[x,0.35,0.066,0.025,0.043,0.94],[x,0.394,0.064,0.023,0.044],
        [x,0.44,0.064,0.031,0.036,0.95]],7);
      torso(SKIN,LOWER,[[x-s*0.032,0.338,0.091,0.011,0.012,0.92],
        [x-s*0.026,0.36,0.096,0.014,0.016],[x-s*0.014,0.398,0.088,0.014,0.019]],5);
      for(let j=0;j<4;j++) {
        const z=0.035+0.02*j, tip=0.278+0.009*Math.abs(j-2);
        torso(FINGER,LOWER,[[x-s*0.013,tip,z,0.009,0.008,0.87],
          [x-s*0.004,0.323,z,0.013,0.011],[x,0.364,z,0.019,0.012,0.83]],5);
      }
    } else block(SKIN,LOWER,x,0.38+lift,0.064,0.087,0.118,0.089);
    if (s>0) block(PHONE,LOWER,x,0.314+lift,0.105,0.101,0.154,0.018);
  }
  return geometry();
  function geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position",new THREE.Float32BufferAttribute(position,3));
    g.setAttribute("fanPart",new THREE.Float32BufferAttribute(tags,3));
    g.setIndex(index);
    g.computeVertexNormals();
    // Account for a raised hand above the neutral pose during culling.
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0,0.88+lift,0.15),1.42);
    return g;
  }
}

// Keep gesture timing and posture independent even for neighbours wearing
// matching colours. One shared world-space focus makes spectators track
// a passing car, then ease back to watching the next section of road.
const fanVertex = `
  attribute vec3 fanPart;
  attribute vec4 fan;
  uniform float crowdTime, crowdRain;
  uniform vec4 crowdFocus;
  varying vec4 garment;
  varying vec4 character;

  mat2 turn(float a) {
    float c=cos(a), s=sin(a);
    return mat2(c,-s,s,c);
  }

  void poseFan(inout vec3 p,inout vec3 n,inout vec3 col) {
    float part=fanPart.x, joint=fanPart.y;
    float seed=fan.x, mood=fan.y, shelter=fan.z, lift=abs(fan.w);
    bool official=fan.w<0.0;
    vec4 v = fract(seed*vec4(41.35,13.05,174.22,311.09));
    vec4 w = fract(seed*vec4(103.4,229.5,6.87,57.24));
    // Open-mouthed expressions belong to the most animated supporters.
    float portrait = floor(fract(seed*181.67)*16.0);
    if (mod(portrait,4.0)==0.0 && portrait<12.0 && mood<0.66) portrait+=1.0;
    if (mood>0.90) portrait=4.0*floor(3.0*v.w);
    vec3 hair = mix(vec3(0.017,0.012,0.009),vec3(0.32,0.205,0.094),pow(v.x,4.0));
    if (portrait==7.0 || portrait==11.0 || portrait==14.0) hair+=vec3(0.14,0.13,0.12);
    float tone = (portrait==6.0 ? 0.33 : portrait==14.0 || portrait==8.0 ? 0.78 : 1.0);
    vec3 skin = vec3(0.56,0.283,0.203)*tone*(0.58+0.71*v.z);
    vec3 trim = v.w<0.31 ? vec3(0.025,0.035,0.05) : vec3(0.7,0.65,0.6);
    bool hood = w.x>0.71 && crowdRain>0.08+0.7*v.x;
    bool cap = w.x<0.52 || official;
    bool phone = mood>0.66 && mood<0.84;
    bool sleeves = w.z<0.38+0.62*crowdRain || official;
    vec3 colour = col;
    if (part==${TROUSERS}.0) colour=mix(vec3(0.018,0.02,0.022),vec3(0.094,0.133,0.202),w.w);
    if (part==${SKIN}.0 || part==${FINGER}.0) colour=skin;
    if (part==${SHOE}.0) colour=w.y>0.7 ? vec3(0.39) : vec3(0.024);
    if (part==${CAP}.0 || part==${PEAK}.0) colour=hood ? col : cap ? (w.y>0.72 ? trim : col) : hair;
    if (part==${HAIR}.0) colour=hood ? col : hair;
    if (part==${TRIM}.0) colour=v.x>0.53 ? trim : col*0.45;
    if (part==${CUFF}.0) colour=sleeves ? col*0.36 : (v.x<0.36 ? trim : skin);
    if (part==${SLEEVE}.0) colour=sleeves ? col*0.8 : skin;
    if (part==${SHADES}.0 || part==${PHONE}.0) colour=vec3(0.012,0.017,0.024);
    if (part==${EAR}.0) colour=v.y<0.13 ? vec3(0.92,0.47,0.018) : vec3(0.015);
    if (part==${CHAIR}.0) colour=vec3(0.036,0.07,0.115);
    if (official) {
      if (part==${TROUSERS}.0) colour=col*0.76;
      if (part==${CAP}.0 || part==${PEAK}.0) colour=vec3(0.78);
    }
    garment=vec4(p.x,p.y-lift,p.z,part);
    character=vec4(seed,joint,portrait,official ? 1.0 : 0.0);
    col=colour*fanPart.z*shelter;
    if ((mood<0.0 && part!=${CHAIR}.0) || (!cap && part==${PEAK}.0) ||
        (!phone && part==${PHONE}.0) || (v.y>0.19 && !official && part==${EAR}.0) ||
        ((w.w>0.33 || crowdRain>0.38) && part==${SHADES}.0)) {
      p=vec3(0.0);
      return;
    }
    if (part==${CHAIR}.0) return;
    float t = crowdTime*(0.87+0.56*w.y)+seed*52.0;
    vec3 target = crowdFocus.xyz-instanceMatrix[3].xyz;
    float d2 = dot(target,target);
    float close = crowdFocus.w*(1.0-smoothstep(900.0,6500.0+2400.0*v.y,d2));
    float side = sign(p.x);
    // Some spectators half-rise as the car passes. Keep their feet
    // planted, extending the legs from the knee and lifting the torso.
    float rise = lift==0.0 ? smoothstep(0.80,0.952,mood)*(0.055+0.17*close) : 0.0;
    if (joint==${LEGS}.0) {
      p.x+=side*(0.069*w.x-0.023)*(1.0-smoothstep(0.29,0.55,p.y));
      if (rise>0.0) p.yz+=vec2(1.0,0.71)*rise*(1.0-smoothstep(0.016,0.35,p.z))*smoothstep(0.24,0.47,p.y);
      return;
    }
    float lean = 0.55*(v.w-0.31)+0.037*sin(t)+0.13*close+0.37*rise;
    // Change the cut of the shoulders independently of the waist. Keep
    // shoulder and sleeve pivots together even for a slouching spectator.
    if (joint!=${HEAD}.0) {
      p.x*=0.93+0.27*(w.y-0.39)+0.15*(v.x-0.5)*smoothstep(0.58,1.02,p.y-lift);
      if (joint==${CHEST}.0) p.z+=0.063*(w.x-0.23)*sin(7.5*(p.y-0.54-lift));
    }
    if (joint==${HEAD}.0) {
      if (part==${HAIR}.0) {
        float longHair = mod(floor(portrait/4.0),2.0)==0.0 ? 0.29+0.71*w.z : 0.1*w.z;
        p.y-=max(longHair,hood?0.49:0.0)*0.29*(1.0-step(1.21,p.y-lift));
        p.x*=hood ? 1.24 : 0.91+0.28*longHair;
        p.z+=hood ? 0.018 : -0.03*longHair;
      }
      if (part==${CAP}.0 && hood) p.xz=vec2(0.0,0.08)+(p.xz-vec2(0.0,0.08))*1.18;
      if (part==${CAP}.0 && !cap && !hood) {
        p.y+=0.011*sin(p.x*96.0+32.0*p.z+41.0*seed)+0.035*(w.x-0.78);
        p.x*=1.01+0.14*w.z;
        p.z+=0.012*sin(p.x*57.0+seed*18.0);
      }
      if (part==${PEAK}.0) p.y-=abs(p.x)*0.18;
      p.y-=0.019;
      p.x*=0.89+0.18*v.y;
      float tracking = dot(target,normalize(instanceMatrix[0].xyz))*inversesqrt(d2+4.0);
      mat2 pitch = turn(lean+0.033+0.28*(w.w-0.55)+0.07*sin(t+v.y));
      p.yz=vec2(1.09+lift,0.08)+pitch*(p.yz-vec2(1.09+lift,0.08));
      n.yz=pitch*n.yz;
      mat2 look = turn((v.y-0.5)*(1.21-0.93*close)+0.067*sin(t+1.7)+1.04*close*tracking);
      p.xz=vec2(0.0,0.08)+look*(p.xz-vec2(0.0,0.08));
      n.xz=look*n.xz;
    }
    if (joint>=${UPPER}.0) {
      bool cheer = mood>=0.84 && (side<0.0 || v.z>0.52);
      bool film = phone && side>0.0;
      if (part==${FINGER}.0) {
        float curl=1.0-smoothstep(0.272,0.366,p.y);
        float grip=film || (cheer && w.w>0.36) ? 1.0 : 0.22;
        p.x-=side*0.033*curl*grip;
        p.y+=curl*curl*0.058*grip;
      }
      float wave = sin(4.4*t+side);
      float raise = 0.18+0.6*v.y-0.34*step(0.1,lift)+0.035*wave+side*0.17*(v.z-0.5);
      float bend = 0.63+0.49*w.y+side*0.19*(v.x-0.5);
      if (cheer) {
        raise = 1.17+0.91*close+0.28*wave+0.49*w.x;
        bend = 0.58+0.41*wave;
      } else if (film) {
        raise = 1.12+0.32*close+0.07*sin(t);
        bend = 1.49-0.14*close;
      } else if (mood>0.54 && mood<0.66) {
        // Hands together in front of the chest.
        raise = 0.8;
        bend = 1.54;
        p.x -= side*(0.089+0.041*sin(12.0*t))*smoothstep(0.0,0.30,0.69+lift-p.y);
      } else if (mood>=0.26 && mood<0.38) {
        // Folded arms; one forearm sits slightly above the other.
        raise=0.33+0.1*side;
        bend=1.82+0.1*side;
        if (joint==${LOWER}.0) {
          mat2 across=turn(side*0.93);
          vec2 pivot=vec2(side*0.196,0.687+lift);
          p.xy=pivot+across*(p.xy-pivot);
          n.xy=across*n.xy;
        }
      } else if (mood<0.18 && side<0.0) {
        raise=0.64+0.16*w.y;
        bend=2.27+0.12*sin(t);
        p.x+=0.08*smoothstep(0.0,0.26,0.67+lift-p.y);
      }
      vec2 shoulder=vec2(0.949+lift,0.062);
      vec2 elbow=vec2(0.687+lift,0.064);
      if (joint==${LOWER}.0) {
        mat2 forearm=turn(bend);
        p.x-=side*min(0.07,max(0.0,elbow.x-p.y)*0.22);
        p.yz=elbow+forearm*(p.yz-elbow);
        n.yz=forearm*n.yz;
      }
      mat2 arm=turn(raise);
      p.yz=shoulder+arm*(p.yz-shoulder);
      n.yz=arm*n.yz;
    }
    vec2 seat=vec2(0.52+lift,0.032);
    mat2 spine=turn(-lean);
    p.yz=seat+spine*(p.yz-seat);
    n.yz=spine*n.yz;
    p.x+=(w.w-0.5)*0.216*max(0.0,p.y-seat.x);
    p.yz+=vec2(1.0,0.71)*rise;
  }
`;

// Paint features in the undeformed pose so clothing follows the arms and
// the face follows the head. Fade subpixel marks out on a long/wide shot.
const fanFragment=`
  varying vec4 garment;
  varying vec4 character;
  uniform sampler2D supporters, textiles;
  uniform float crowdRain;
  uniform bool haveFaces, haveFabric;
  float patchAt(vec2 p, vec2 center, vec2 extent, float aa) {
    vec2 d=abs(p-center)-extent;
    return 1.0-smoothstep(-aa,aa,max(d.x,d.y));
  }
  void dress(inout vec3 colour) {
    vec3 p=garment.xyz;
    float x=abs(p.x), y=p.y, part=floor(garment.w+0.5);
    float joint=floor(character.y+0.5);
    float aa=max(0.001,length(fwidth(p))*0.35);
    float show=1.0-smoothstep(0.009,0.05,aa);
    if (show<=0.0) return;
    float seed=character.x;
    vec4 style=fract(seed*vec4(284.12,521.23,100.9,73.208));
    vec3 base=colour;
    if (character.w>0.5 && (part==${SHIRT}.0 || part==${TROUSERS}.0 || part==${SLEEVE}.0)) {
      float stripe=min(min(abs(y-0.289),abs(y-0.593)),abs(y-0.88));
      colour=mix(colour,vec3(0.76,0.79,0.7),1.0-smoothstep(0.018,0.03+aa,stripe));
    } else if(part==${SHIRT}.0) {
      // Jersey panels, team stripes, zipped rain jackets and passes.
      vec3 ink=style.z<0.4 ? vec3(0.012,0.018,0.037) : vec3(0.74,0.747,0.692);
      float shoulder=smoothstep(0.967-aa,0.978+aa,y-0.22*(x-0.14));
      if(style.x>0.68) colour=mix(colour,ink,0.88*shoulder);
      if (joint==${CHEST}.0) {
        float cloth=1.0;
        float garmentType=crowdRain>0.52 && style.y>0.25 ? 2.0 : floor(4.0*style.w);
        if (haveFabric) {
          vec2 tile=vec2(mod(garmentType,2.0),floor(0.5*garmentType));
          vec2 at=vec2(p.x*2.09+0.5,(1.064-y)*1.69);
          at.y+=0.046*sin(seed*47.0+7.0*p.x);
          vec2 coord=(tile+clamp(at,vec2(0.05),vec2(0.95)))*0.5;
          // Neutral fabric stores illumination, independent of team colour.
          cloth=clamp(4.32*textureLod(textiles,coord,clamp(log2(aa*790.0),0.0,4.0)).g,0.23,1.87);
        }
        if(style.x<0.27) {
          float stripe=abs(y-0.846+0.31*p.x);
          colour=mix(colour,ink,0.85*(1.0-smoothstep(0.032-aa,0.032+aa,stripe)));
        }
        if(p.z>0.093) {
          if(style.z<0.65) {
            if(garmentType==2.0) colour=mix(colour,vec3(0.012),1.0-smoothstep(0.003,0.005+aa,x));
            colour=mix(colour,ink,patchAt(p.xy,vec2(0.09,0.91),vec2(0.031,0.019),aa));
            colour=mix(colour,ink,patchAt(p.xy,vec2(-0.091,0.918),vec2(0.039,0.009),aa));
            colour=mix(colour,ink,patchAt(p.xy,vec2(-0.094,0.894),vec2(0.027,0.005),aa));
          } else if(style.w<0.53) {
            float logo=abs(abs(x+0.37*(y-0.844)-0.046)-0.022);
            colour=mix(colour,ink,patchAt(vec2(logo,y),vec2(0.0,0.844),vec2(0.012,0.05),aa));
          }
          if(style.y>0.77) {
            float cord=abs(abs(p.x+(style.x-0.5)*(1.0-y)*0.18)-0.313*(y-0.737));
            colour=mix(colour,vec3(0.014,0.017,0.022),1.0-smoothstep(0.006,0.012+aa,cord));
            float mid=(0.5-style.x)*0.049;
            colour=mix(colour,vec3(0.62,0.645,0.63),patchAt(p.xy,vec2(mid,0.714),vec2(0.041,0.051),aa));
            colour=mix(colour,vec3(0.42,0.031,0.016),patchAt(p.xy,vec2(mid,0.74),vec2(0.041,0.013),aa));
          }
        }
        colour*=cloth;
      } else {
        if(style.z<0.7) colour=mix(colour,ink,patchAt(vec2(0.0,y),vec2(0.0,0.79),vec2(1.0,0.014),aa));
        colour*=0.93+0.07*sin(y*86.0+p.z*42.0);
      }
    } else if (part==${SKIN}.0 && joint==${HEAD}.0 && p.z>0.13) {
      if (haveFaces) {
        // Match the eyes and lips on the four rows of the photo sheet.
        // The animated jaw, ears, nose and head remain real geometry.
        float id=floor(character.z+0.5), row=floor(id*0.25);
        float eyes=row==0.0 ? 0.387 : row==2.0 ? 0.369 : 0.336;
        vec2 at=vec2(0.5+p.x*4.81,eyes+(1.189-y)*5.08);
        vec2 tile=vec2(mod(id,4.0),row);
        vec2 coord=(tile+clamp(at,vec2(0.076),vec2(0.924)))*0.25;
        float mip=clamp(log2(aa*1080.0),0.0,3.0);
        vec3 portrait=textureLod(supporters,coord,mip).rgb;
        // Transfer detail relative to the cheek, matching skin on the
        // neck and hands. Fade into the mesh before the patch boundary.
        vec3 cheek=textureLod(supporters,(tile+vec2(0.681,0.515))*0.25,3.8).rgb;
        vec2 edge=abs(at-0.5);
        float weight=smoothstep(0.132,0.176,p.z)*(1.0-smoothstep(0.336,0.468,max(edge.x,edge.y)));
        colour*=mix(vec3(1.0),clamp(portrait/max(cheek,vec3(0.05)),0.025,4.4),weight);
      } else {
      vec2 eye=vec2(x-0.036,y-1.189);
      float socket=1.0-smoothstep(0.009,0.038+aa,length(eye*vec2(0.83,1.5)));
      float iris=1.0-smoothstep(0.006,0.012+aa,length(eye*vec2(0.73,1.5)));
      float brow=patchAt(vec2(x,y-0.12*x),vec2(0.035,1.201),vec2(0.024,0.004),aa);
      float lip=patchAt(vec2(p.x,y+0.16*x),vec2(0.0,1.119),vec2(0.027,style.w>0.79?0.011:0.004),aa);
      colour*=(1.0-0.42*socket)*(1.0-0.91*max(brow,iris))*(1.0-vec3(0.63,0.85,0.86)*lip);
      float stubble=1.0-smoothstep(1.12,1.149,y-0.28*x);
      if(style.x<0.32) colour*=1.0-0.78*stubble;
      }
      if(fract(103.4*seed)<0.52) colour*=1.0-0.42*smoothstep(1.154,1.201,y);
    } else if (part==${SHADES}.0) {
      colour+=vec3(0.05,0.115,0.21)*smoothstep(1.18,1.208,y);
    } else if (part==${CAP}.0 && fract(103.4*seed)<0.52) {
      if(p.z>0.165) {
        float ink=patchAt(vec2(mod(p.x+0.42*(1.268-y),0.017),y),vec2(0.009,1.268),vec2(0.005,0.012),aa);
        colour=mix(colour,vec3(0.758,0.71,0.58),ink*(1.0-smoothstep(0.02,0.029,x)));
      }
    } else if (part==${HAIR}.0 || part==${CAP}.0) {
      float fiber=sin(p.x*554.0+p.z*228.0+sin(33.0*y))*sin(190.0*p.x-55.0*y);
      colour*=1.0+0.37*fiber*(1.0-smoothstep(0.002,0.008,aa));
    }
    colour=mix(base,colour,show);
  }
`;

function material(time, rain, focus) {
  const mat = new THREE.MeshStandardMaterial({roughness:0.9, envMapIntensity:0.62});
  const haveFaces={value:false}, haveFabric={value:false};
  function load(name,ready) {
    if (typeof document==="undefined") return {value:null};
    const map=new THREE.TextureLoader().load("/assets/crowd-"+name+".webp",()=>{ready.value=true;});
    map.colorSpace=THREE.SRGBColorSpace;
    map.flipY=false;
    mat.addEventListener("dispose",()=>map.dispose());
    return {value:map};
  }
  const supporters=load("faces",haveFaces), textiles=load("fabric",haveFabric);
  mat.onBeforeCompile = shader=>{
    Object.assign(shader.uniforms,{crowdTime:time,crowdRain:rain,crowdFocus:focus,
      supporters,textiles,haveFaces,haveFabric});
    shader.vertexShader = fanVertex+shader.vertexShader
      .replace("#include <beginnormal_vertex>",`#include <beginnormal_vertex>
        vec3 fanPosition = position;
        poseFan(fanPosition,objectNormal,vColor.rgb);`)
      .replace("#include <begin_vertex>","vec3 transformed=fanPosition;");
    shader.fragmentShader=fanFragment+shader.fragmentShader
      .replace("#include <color_fragment>","#include <color_fragment>\ndress(diffuseColor.rgb);");
  };
  return mat;
}

const clothing = [0x24334b,0x141d28,0x214991,0x454847,0xe2e1d4,0xac2720,0xf47d18,
  0x285e66,0x261f1b,0xe4ba37,0x7296af,0x801e29,0xe6e7e8,0x3f4559,0x277b62,0x292931];
const teams = [0xcc261c,0xe57e12,0x15233a,0x24549c,0x1b7473,0xa11924];

export function audience(scene, random, time, rain, mobile) {
  const focus = {value:new THREE.Vector4()};
  const fabric = material(time,rain,focus);
  const dress = grandstandDetails(scene,time);
  const blocks = [], templates = new Map();
  const pick = list => list[Math.floor(random()*list.length)];
  const up = new THREE.Vector3(0,1,0);
  const facing = new THREE.Quaternion(), size = new THREE.Vector3();
  const p = new THREE.Vector3(), tint = new THREE.Color();

  function batch(matrix, standing=false, official=false) {
    const instances = [], data=[], colours=[];
    let colors;
    const local = pick(teams);
    let family = local;
    return {
      team:local,
      add(x,y,z,depth=1,occupied=true,yaw=0,basis=matrix,uniform=null) {
        if (random()<0.32) family = random()<0.5 ? local : pick(teams);
        const shirt = uniform ?? (random()<0.35 ? family : pick(clothing));
        tint.setHex(shirt).multiplyScalar(0.71+0.37*random());
        colours.push(tint.r,tint.g,tint.b);
        const width=0.81+0.28*random(), height=0.86+0.24*random();
        facing.setFromAxisAngle(up,yaw+(random()-0.5)*(standing ? 0.68 : 0.29));
        size.set(width,height,0.85+random()*0.18);
        instances.push(new THREE.Matrix4().compose(p.set(x,y,z),facing,size).premultiply(basis));
        const mood=uniform!=null ? 0.16+0.32*random() : random();
        data.push(random(),occupied ? mood : -1,depth,official ? -0.39 : standing ? 0.39 : 0);
        return instances.length-1;
      },
      uniform(index,color) {
        // Shared by every level of detail, including the reflected seats.
        colors.setXYZ(index,color.r,color.g,color.b);
        colors.needsUpdate=true;
      },
      build() {
        if (!instances.length) return;
        const info=new THREE.InstancedBufferAttribute(new Float32Array(data),4);
        colors=new THREE.InstancedBufferAttribute(new Float32Array(colours),3);
        let placement;
        function make(detailed,distant=false,compact=false) {
          const key = (standing ? 4 : 0)+(detailed ? 1 : compact ? 3 : distant ? 2 : 0);
          if (!templates.has(key)) templates.set(key,spectatorMesh(standing,detailed,distant,compact));
          const template=templates.get(key);
          // The vertex/index storage is shared across stands. Only the
          // per-seat data and placement matrices change between sections.
          const geo = new THREE.BufferGeometry();
          for (const name in template.attributes) geo.setAttribute(name,template.attributes[name]);
          geo.setIndex(template.index);
          geo.setAttribute("fan",info);
          geo.boundingSphere = template.boundingSphere;
          const mesh = new THREE.InstancedMesh(geo,fabric,instances.length);
          mesh.name = detailed ? "Spectators" : compact ? "Spectators (panorama)" : distant ? "Spectators (distant)" : "Spectators (wide)";
          mesh.instanceColor=colors;
          if (placement) mesh.instanceMatrix=placement;
          else {
            instances.forEach((m,i)=>mesh.setMatrixAt(i,m));
            placement=mesh.instanceMatrix;
          }
          mesh.computeBoundingSphere();
          mesh.receiveShadow=true;
          scene.add(mesh);
          return mesh;
        }
        const far=make(false), near=mobile ? null : make(true);
        if (near) near.visible=false;
        const distant=make(false,true), compact=make(false,true,true);
        distant.visible=compact.visible=false;
        blocks.push({near,far,distant,compact});
      },
    };
  }

  return {
    batch,
    stand(matrix,layout) {
      const {rows,columns,run,rise,base,front,covered,occupancy}=layout;
      const seats=batch(matrix);
      const fill=occupancy ?? (0.73+0.26*random());
      const aisle=columns>80 ? 26 : 18;
      for (let r=0;r<rows;r++) {
        const shade=covered ? 0.74-0.42*r/rows : 0.92;
        for (let j=0;j<columns;j++) {
          const col = j-(columns-1)/2;
          if (Math.abs(col-aisle*Math.round(col/aisle))<0.99) continue;
          const occupied=random()<fill;
          seats.add(col*0.65+0.032*Math.sin(j*13.4+r),base+r*rise,front-r*run,shade,occupied);
        }
      }
      seats.build();
      if(run<1.5) dress(matrix,layout,aisle,seats.team);
    },
    update(camera,height,car) {
      if (car) focus.value.set(car.x,0,-car.y,Math.min(1,(car.v||0)/32));
      else focus.value.w=0;
      const focal=height*camera.projectionMatrix.elements[5]/2;
      for (const block of blocks) {
        const {near,far,distant,compact}=block;
        const sphere=far.boundingSphere;
        const distance=Math.max(1,sphere.center.distanceTo(camera.position)-sphere.radius*0.58);
        const px=focal/distance;
        // Hysteresis avoids changing the crowd every other frame on a zoom.
        block.px=px;
        block.primary=px<0.75 ? null : near && px>(near.visible ? 33 : 42) ? near :
          px>(far.visible ? 9 : 11) ? far : px>(distant.visible ? 3.9 : 4.8) ? distant : compact;
        if (near) near.visible=block.primary===near;
        far.visible=block.primary===far;
        distant.visible=block.primary===distant;
        compact.visible=block.primary===compact;
      }
    },
    secondary(active) {
      for (const {near,far,distant,compact,primary,px} of blocks) {
        if(!primary) continue;
        const use=active ? (px>45 ? far : px>17 ? distant : compact) : primary;
        if(near) near.visible=near===use;
        far.visible=far===use;
        distant.visible=distant===use;
        compact.visible=compact===use;
      }
    },
  };
}
