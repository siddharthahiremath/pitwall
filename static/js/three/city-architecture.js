// Cross sections for the near buildings. All profiles run IN from the original
// perimeter, so a projecting slab never crosses a placement or camera clearance.
// World XZ outlines are counterclockwise, including the inside of a crescent.
export function perimeter(points) {
  const sides = points.map(([x,z], i) => {
    const [u,v] = points[(i+1)%points.length];
    const length = Math.hypot(u-x,v-z);
    return { x, z, length, nx:(v-z)/length, nz:(x-u)/length };
  });
  // Intersect neighbouring offset lines so even the round corners meet.
  for (let i=0;i<sides.length;i++) {
    const a=sides[(i+sides.length-1)%sides.length], b=sides[i];
    const k=1/(1+a.nx*b.nx+a.nz*b.nz);
    b.dx=(a.nx+b.nx)*k;
    b.dz=(a.nz+b.nz)*k;
  }
  return sides;
}

const at = (p,y,d) => [p.x-p.dx*d,y,p.z-p.dz*d];
export const inset = (sides,d) => sides.map(p => [p.x-p.dx*d,p.z-p.dz*d]);

// Join two contours. A level strip faces up if it runs inward, down if
// outward. The other strips face the street.
function trim(mesh,sides,y0,d0,y1,d1,colour) {
  let a=sides.at(-1);
  for (const b of sides) {
    const away=y0===y1 ? [a.x,y0+Math.sign(d0-d1),a.z] : [a.x-a.nx*5,y0,a.z-a.nz*5];
    mesh.quad(at(a,y0,d0),at(b,y0,d0),at(b,y1,d1),at(a,y1,d1),colour,away);
    a=b;
  }
}

const soffit=0x45464a, coping=0xc9c3b5, metal=0x787d83, rail=0x334752;

export function architecture({misc,neon,Frame,nearCl,MOBILE}) {
  function terrace(sides,y,depth,walkway) {
    trim(misc,sides,y,depth,y,0,soffit);
    trim(misc,sides,y,0,y+0.38,0,coping);
    trim(misc,sides,y+0.38,0,y+0.38,depth,metal);
    if (walkway) {
      trim(misc,sides,y+0.38,0.16,y+1.3,0.16,rail);
      if (!MOBILE) trim(misc,sides,y+1.3,0.13,y+1.4,0.13,coping);
    }
  }

  // Glazed bays sit behind the structure. Hotels have stacked balconies,
  // offices have full-height blades and recessed mechanical floors.
  function tower(outline,base,top,style,body,crown) {
    const [pitch,floor,,kind]=style;
    if (top-base<18 || kind===3 || kind===6) return outline;
    const close=outline.some(([x,z])=>nearCl(x,-z,MOBILE ? 115 : 215));
    if (!close && top-base<(MOBILE ? 72 : 37)) return outline;
    const sides=perimeter(outline);
    const hotel=kind===1 || kind===2, ribbon=kind===5;
    // Keep the lift shafts and the service floor on the middle blocks.
    // At this distance the fine balcony rails would be subpixel.
    if (!close) {
      const recess=1.3;
      const level=base+Math.floor((top-base)*0.63/floor)*floor;
      trim(misc,sides,level,0.3,level+floor,0.3,rail);
      trim(misc,sides,top,recess,top,0,soffit);
      for (const {x,z,nx,nz,length} of sides) {
        if (length<14) continue;
        const t=length*(hotel ? 0.69 : 0.34), width=Math.min(6,length*0.18);
        const f=Frame.rigid(x-t*nz,z+t*nx,[nx,nz],width);
        misc.frame(f).box(-width/2,width/2,base,top+(ribbon ? 4 : 2),-recess-0.42,0,
          [soffit,soffit,null,metal,metal,hotel ? body : coping]);
      }
      return inset(sides,recess);
    }
    const depth=hotel ? 1.95 : ribbon ? 1.45 : 1.15;
    const period=hotel ? 3 : ribbon ? 5 : 9;
    const first=Math.ceil((base+1)/floor);
    const stride=MOBILE ? period*2 : period;
    for(let k=first+stride;k*floor<top-4;k+=stride) {
      const y=k*floor-0.2;
      terrace(sides,y,depth,hotel || ribbon);
      if (!hotel && !ribbon) {
        trim(misc,sides,y+0.38,0.36,y+floor-0.42,0.36,rail);
        trim(misc,sides,y+floor-0.42,0.15,y+floor,0.15,metal);
      }
    }
    // The roof lip closes the recess, including when this is a setback.
    trim(misc,sides,top,depth,top,0,soffit);
    trim(misc,sides,top-0.42,0,top,0,metal);
    for (const {x,z,nx,nz,length} of sides) {
      if (length<4) continue;
      const step=hotel ? pitch*3 : ribbon ? 19 : pitch*5;
      const count=Math.max(1,Math.round(length/(step*(MOBILE ? 1.65 : 1))));
      const width=hotel ? 0.53 : ribbon ? 1.25 : 0.46;
      for (let i=0;i<count;i++) {
        const t=(i+0.5)*length/count;
        const f=Frame.rigid(x-t*nz,z+t*nx,[nx,nz],width);
        const raised=crown!=null && !hotel && i%3===0;
        const end=raised ? top+4.8 : top;
        // Keep the deep returns in shade even outside the sun shadow map.
        const front=hotel ? body : metal;
        misc.frame(f).box(-width/2,width/2,base,end,-depth-0.1,-0.04,
          [soffit,soffit,null,metal,metal,front]);
        if (raised) neon.frame(f).vz(-0.11,0.11,top-5,end,-0.02,1,crown);
      }
    }
    return inset(sides,depth);
  }

  // Real slab ends and supports in front of the dark parking aisles.
  function parking(outline,decks,body) {
    if (!outline.some(([x,z])=>nearCl(x,-z,MOBILE ? 95 : 185))) return outline;
    const sides=perimeter(outline), depth=3.6;
    for (let i=1;i<=decks;i++) {
      const y=i*3.1;
      trim(misc,sides,y-0.3,depth,y-0.3,0,soffit);
      trim(misc,sides,y-0.3,0,y+0.72,0,body);
      trim(misc,sides,y+0.72,0,y+0.72,0.27,metal);
      if (i<decks) trim(misc,sides,y,0.27,y,depth,soffit);
    }
    for (const {x,z,nx,nz,length} of sides) {
      const n=Math.round(length/7.5);
      for (let i=0;i<n;i++) {
        const t=(i+0.5)*length/n;
        const f=Frame.rigid(x-t*nz,z+t*nx,[nx,nz],1);
        misc.frame(f).box(-0.36,0.36,0,decks*3.1,-1.4,-0.41,body);
      }
    }
    return inset(sides,depth);
  }

  // Two storeys of recessed shops under a projecting cornice. Choose a
  // structure per block without consuming the track layout's random stream.
  function arcade(outline,top,body,accent,walls) {
    const sides=perimeter(outline);
    const braces=Math.floor(top*10)%3===0, deep=braces ? 2.8 : 1.9;
    walls(inset(sides,deep),0,7,[2.65,7,1,6],rail,0);
    const floors=Math.max(1,Math.round((top-8)/4.6));
    walls(inset(sides,1.55),7.85,top,[1.9,(top-7.85)/floors,0.62,0],body,0,7.85);
    trim(misc,sides,3.1,deep-0.14,3.33,deep-0.14,metal);
    trim(misc,sides,7,deep,7,0,soffit);
    trim(misc,sides,7,0,7.95,0,rail);
    trim(misc,sides,7.95,0,7.95,1.55,metal);
    trim(misc,sides,top-1.1,1.55,top-1.1,0,soffit);
    trim(misc,sides,top-1.1,0,top,0,body);
    for (const {x,z,nx,nz,length} of sides) {
      const n=Math.max(2,Math.round(length/(MOBILE ? 15 : 10))), bay=length/n;
      const f=Frame.rigid(x-nz*length/2,z+nx*length/2,[nx,nz],length);
      misc.frame(f); neon.frame(f);
      for (let i=0;i<n;i++) {
        const u=(i+0.5)*bay-length/2;
        if (braces) {
          for (const k of [-1,1]) {
            misc.beam([u,0,-1.1],[u+k*(bay/2-0.25),7,-1.1],0.52,coping,0.64);
          }
        } else {
          misc.box(u-0.52,u+0.52,0,7,-deep,-0.22,body);
          if (!MOBILE) misc.box(u-0.72,u+0.72,0,0.84,-deep,-0.08,rail);
        }
        misc.box(u-0.42,u+0.42,7.95,top-1.1,-1.65,-0.1,braces ? metal : body);
        if (!MOBILE) {
          // A warm downlight under each soffit, a thin lit reveal on the piers.
          neon.vz(u-bay*0.26,u+bay*0.26,6.8,6.96,-deep+0.24,1,0xffdfaa);
          neon.vz(u-0.07,u+0.07,8.15,top-1.3,-0.075,1,accent);
        }
      }
    }
  }

  // Entrance canopy carried by splayed steel brackets. The roof lights
  // and cross-members are visible under the eaves from a car.
  function entrance(f,cx,width,z,accent) {
    const x0=cx-width/2, x1=cx+width/2;
    misc.frame(f); neon.frame(f);
    misc.box(x0,x1,7.45,8.18,z-16,z,rail);
    misc.box(x0-0.25,x1+0.25,8.18,8.46,z-16.25,z,coping);
    const n=Math.max(2,Math.round(width/10));
    for (let i=0;i<=n;i++) {
      const x=x0+1.6+(width-3.2)*i/n;
      misc.box(x-0.62,x+0.62,0,0.85,z-13.6,z-12.4,metal);
      misc.cyl(x,z-13,0.85,4.95,0.37,8,coping);
      for (const sign of [-1,1])
        misc.beam([x,4.5,z-13],[x,7.3,z-13+sign*2.45],0.33,coping);
      misc.box(x-0.23,x+0.23,7.05,7.45,z-16,z,metal);
      neon.box(x-0.09,x+0.09,6.93,7.05,z-15.8,z,0xffdb98);
    }
    neon.vz(x0,x1,7.69,7.95,z-16.04,-1,accent);
    for (const side of [-1,1]) neon.vx(cx+side*(width/2+0.04),7.69,7.95,z-16,z,side,accent);
  }

  // A sloping roof screen. The ribs step up to a peak over one end
  // of the penthouse and carry a continuous illuminated top rail.
  function crest(f,outline,base,cx,width,accent) {
    misc.frame(f); neon.frame(f);
    const tip=([x,z])=>[x,base+7+17*(0.5+(x-cx)/width),z];
    const lip=outline.map(tip);
    for(let i=0;i<lip.length;i++) {
      const a=lip[i], b=lip[(i+1)%lip.length];
      const n=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[2]-a[2])/(MOBILE ? 10 : 5)));
      neon.beam(a,b,0.74,accent);
      for(let j=0;j<n;j++) {
        const p=a.map((v,k)=>v+(b[k]-v)*j/n);
        const foot=[p[0],base+1.25,p[2]];
        misc.beam(foot,p,0.63,metal);
      }
    }
  }

  // Roof plant with louvred intakes, a pair of fan shrouds and a service riser.
  function plant(f,x,z,y,w,d,h,body) {
    misc.frame(f);
    misc.box(x,x+w,y,y+h,z,z+d,body);
    if (MOBILE) return;
    const r=Math.min(w/4.8,d*0.38);
    for(const u of [x+w*0.26,x+w*0.74]) {
      misc.cyl(u,z+d/2,y+h,y+h+0.24,r,8,rail);
      misc.cyl(u,z+d/2,y+h+0.24,y+h+0.35,r*0.43,6,metal);
    }
    for(let j=1;j<=3;j++)
      misc.vz(x+0.26,x+w-0.26,y+j*h/5,y+(j+0.54)*h/5,z-0.04,-1,rail);
    misc.box(x+w-0.15,x+w+0.65,y,y+h*0.64,z+d*0.24,z+d*0.76,metal);
  }

  // A glazed pedestrian bridge with lattice girders. Place the sign tower
  // on the bridge deck and tie it into both recessed curtain walls.
  function skybridge(f,x,z,gap,y,accent,signWidth,signHeight) {
    const left=x-gap/2-3.4,right=x+gap/2+3.4;
    misc.frame(f); neon.frame(f);
    misc.box(left,right,y,y+8,z-4.3,z+4.3,rail);
    misc.box(left,right,y+8,y+8.6,z-5.2,z+5.2,metal);
    for(const side of [-1,1]) {
      const face=z+side*4.7;
      for(let i=0;i<4;i++) {
        const x0=left+(right-left)*i/4, x1=left+(right-left)*(i+1)/4;
        misc.beam([x0,y+(i%2)*8,face],[x1,y+(1-i%2)*8,face],0.48,coping);
      }
      neon.vz(left,right,y+0.1,y+0.46,face+side*0.28,side,accent);
    }
    misc.box(x-signWidth/2-0.6,x+signWidth/2+0.6,y+8.6,y+10+signHeight,z-4.7,z-2.4,0x171b20);
    for(const h of [y+10,y+8+signHeight]) misc.box(left,right,h,h+1.6,z-2.6,z-1.3,metal);
  }

  // The front 6 m of each roof is clear of both the pool and the towers.
  // Low planters and open pergolas break up the long edge in aerial shots.
  function rooftop(f,x0,x1,z,y,deck) {
    misc.frame(f);
    misc.box(x0,x1,y,y+0.94,z,z+0.42,metal);
    misc.box(x0,x1,y+0.94,y+1.06,z-0.12,z+0.56,coping);
    if (MOBILE) return;
    for(let x=x0+3;x+10<x1;x+=15) {
      misc.box(x,x+10,y,y+0.94,z+0.52,z+2.3,soffit);
      misc.box(x+0.24,x+9.76,y+0.94,y+1.42,z+0.7,z+2.1,0x394d36);
    }
    const left=deck ? deck[0] : x0+5, right=deck ? deck[1] : x1-5;
    for(let x=left;x+12<right;x+=32) {
      for(const u of [x,x+12]) for(const v of [z+2.6,z+5.7])
        misc.box(u-0.16,u+0.16,y,y+3.6,v-0.16,v+0.16,metal);
      for(const v of [z+2.6,z+5.7]) misc.box(x-0.3,x+12.3,y+3.6,y+3.88,v-0.16,v+0.16,metal);
      for(let i=0;i<6;i++)
        misc.box(x+2*i,x+2*i+1.5,y+3.88,y+4.04,z+2.25,z+6,coping);
    }
  }

  return {tower,parking,arcade,entrance,crest,plant,skybridge,rooftop};
}
