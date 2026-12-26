// CC0 ground textures from Poly Haven and OFL fonts from Google Fonts
import fs from "fs"; const out=process.argv[2]; const UA={headers:{"User-Agent":"asset-fetch/1.0"}};
const want={asphalt:"asphalt_track",grass:"leafy_grass",gravel:"gravel_floor_02",concrete:"concrete_wall_007"};
for(const [n,id] of Object.entries(want)){ const j=await (await fetch("https://api.polyhaven.com/files/"+id,UA)).json();
  for(const [k,m] of [["d","Diffuse"],["n","nor_dx"],["r","Rough"]]){ const x=j[m]?.["2k"]?.jpg; if(!x){console.log("missing",id,m,Object.keys(j).join());continue;} const b=Buffer.from(await (await fetch(x.url,UA)).arrayBuffer()); fs.writeFileSync(out+"/"+n+"_"+k+".jpg",b); console.log(n,k,b.length); } }
for(const f of ["sairacondensed/SairaCondensed-Medium","sairacondensed/SairaCondensed-SemiBold","sairacondensed/SairaCondensed-Bold","sairacondensed/SairaCondensed-ExtraBold","sairacondensed/OFL"]){ const e=f.endsWith("OFL")?".txt":".ttf"; const r=await fetch("https://raw.githubusercontent.com/google/fonts/main/ofl/"+f+e); const b=Buffer.from(await r.arrayBuffer()); fs.writeFileSync(out+"/"+f.split("/")[1].replace("OFL","Saira-OFL")+e,b); console.log(f,r.status,b.length); }
