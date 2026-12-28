// Alternate-season race paint for the exhibition grid. Codes identify
// reference paint schemes on the shared NOVA chassis. Use the same
// left, right and top sheets as the stock paint. The cover and
// outboard pod have separate projections even where one occludes the other.
const carbon="#1e2027", white="#e4e4e2", blue="#224ba2", navy="#12234d";
const cyan="#00a6f1", pink="#ed82ad", sea="#6fd4fb", marine="#172d73";

// The wall and the car share this print. Use strokes with the same
// counters and cut terminals on the narrow elements of the front wing.
export function aramco(ctx,x,y,width,height,ink=white) {
  ctx.save();
  ctx.translate(x,y);
  ctx.scale(width/472,height/84);
  ctx.translate(-236,0);
  ctx.lineWidth=16;
  ctx.lineCap="butt";
  ctx.lineJoin="round";
  ctx.strokeStyle=ink;
  ctx.beginPath();
  for(const start of [0,131]) {
    ctx.moveTo(start+64,34);
    ctx.lineTo(start+34,34);
    ctx.bezierCurveTo(start-1,34,start+2,-34,start+37,-34);
    ctx.bezierCurveTo(start+55,-34,start+64,-21,start+64,-4);
    ctx.lineTo(start+64,42);
  }
  ctx.moveTo(94,42);ctx.lineTo(94,-6);
  ctx.bezierCurveTo(94,-23,104,-34,126,-34);
  ctx.moveTo(225,42);ctx.lineTo(225,-11);
  ctx.bezierCurveTo(225,-42,271,-42,271,-11);
  ctx.lineTo(271,42);ctx.moveTo(271,-11);
  ctx.bezierCurveTo(271,-42,317,-42,317,-11);
  ctx.lineTo(317,42);
  ctx.moveTo(383,-32);
  ctx.bezierCurveTo(328,-49,328,49,383,32);
  ctx.moveTo(466,0);
  ctx.ellipse(436,0,30,34,0,0,Math.PI*2);
  ctx.stroke();
  ctx.restore();
}

// The same wings appear on the blunt nose cap and the outer halo.
// Keep the fine ribs separate from the central field.
export function astonWings(p,x,y,w,h) {
  p.shape(white,[[0,.54],[-.22,.38],[-.48,-.08],[-.5,-.44],[-.16,-.46],[0,-.33],
    [.16,-.46],[.5,-.44],[.48,-.08],[.22,.38]].map(([a,b])=>[x+w*a,y+h*b]));
  const line="#364341";
  for(const s of [-1,1]) {
    for(let i=0;i<6;i++) {
      const start=.176+.05*i, tip=.026+.037*i;
      p.shape(line,[[start,-.38],[start+.019,-.38],[tip+.014,.41-.018*i],[tip,.41-.018*i]]
        .map(([a,b])=>[x+s*w*a,y+h*b]));
    }
  }
  p.rect(line,x-w*.17,y-h*.29,w*.34,h*.48);
  p.text("ASTON MARTIN",x,y-h*.054,w*.305,h*.31);
}

function gulf(p,x,y,r) {
  p.dot(white,x,y,r);
  p.dot("#0d305d",x,y,r*.94);
  p.dot("#ee6218",x,y,r*.83);
  p.rect("#0d305d",x-r,y-r*.39,2*r,r*.78);
  p.rect(white,x-r*.94,y-r*.32,r*1.88,r*.64);
  p.text("Gulf",x,y+.02*r,1.49*r,.73*r,"#112954");
}

function battery(p) {
  // A ribbed copper terminal wraps the airbox intake.
  p.rect("#bf6a3c",-91,-192,49,47);
  p.rect("#ecaa76",-87,-192,5,43);
  for(let i=0;i<11;i++)p.rect("#713820",-88+3.1*i,-188,1.1,41);
  p.rect("#cd7b45",-61,-192,7,42);
}

function bwt(p,x,y,w,h) {
  // Give the letters their white outline and blue and pink inserts.
  p.text("BWT",x,y,w,h,marine,0,h*.11,white);
  p.shape("#eb5c8d",[[x-w*.064,y+h*.31],[x-w*.02,y-h*.031],[x+w*.025,y+h*.31]]);
  p.shape("#41a7eb",[[x+w*.037,y+h*.31],[x+w*.082,y-h*.02],[x+w*.12,y+h*.31]]);
}

function word(ctx,letters,x,y,w,h,bold) {
  ctx.save();
  ctx.font=(bold?"900 ":"300 ")+h+"px Helvetica,Arial,sans-serif";
  ctx.translate(x,y);
  ctx.scale(w/ctx.measureText(letters).width,1);
  ctx.fillStyle=white;
  ctx.fillText(letters,0,0);
  ctx.restore();
}

function crest(ctx,p,team) {
  ctx.save();
  ctx.translate(-149,-119);
  ctx.scale(.87,.91);
  p.dot(team.body,0,0,52);
  p.rect(team.band,-3,-53,6,105);
  ctx.fillStyle=team.band;
  ctx.fill(new Path2D(
    "M-54 37 Q-26 11 -24 -10 Q-21 -24 -2 -25 Q19 -26 26 -10 L39 4 "+
    "L34 5 L28 1 L31 6 L29 10 L23 10 L19 4 L15 7 L16 13 L11 14 L7 4 "+
    "L10 -4 L7 -2 L4 3 L8 12 L-2 17 L-9 13 L-7 9 L1 12 L2 6 L-7 -6 "+
    "L-5 2 L-9 5 L-16 5 Q-28 27 -50 42 Z"));
  p.shape(team.body,[[7,-14],[16,-9],[8,-10]]);
  p.shape(team.body,[[21,-4],[25,-2],[22,0]]);
  ctx.restore();
}

function valvoline(ctx,p,x,y,w,h) {
  ctx.save();ctx.translate(x,y);ctx.scale(w/100,h/20);
  p.shape(white,[[-52,-9],[-43,-9],[-40,-3],[-37,-11],[-27,-11],[-37,8],[-44,8]]);
  p.shape("#ec1325",[[-50,-8],[-44,-8],[-36,7],[-43,7]]);
  p.shape("#009ada",[[-37,-10],[-29,-10],[-38,7],[-45,7]]);
  p.text("Valvoline",10,0,79,19);
  ctx.restore();
}

export function seasonPrint(ctx,p,team,number) {
  const {shape,rect,text,dot}=p;
  // FW46
  if(team.name==="Williams")return {
    side() {
      rect(carbon,-504,-225,982,234);
      shape(navy,[[-300,-102],[-202,-141],[-160,-144],[-104,-153],[126,-145],
        [220,-77],[99,-72],[-123,-62],[-227,-64]]);
      shape(blue,[[-242,-112],[-195,-139],[-110,-149],[15,-115],[-107,-109],[-187,-84]]);
      shape(white,[[-271,-111],[-189,-141],[-92,-148],[-100,-144],[-189,-138]]);
      shape("#253477",[[-340,-71],[-217,-94],[-46,-109],[-59,-84],[-226,-68]]);
      shape(blue,[[78,-147],[296,-82],[440,-39],[223,-83],[83,-109]]);
      shape("#f4f2ed",[[95,-107],[217,-86],[411,-35],[258,-76]]);
      shape("#dc2028",[[104,-105],[217,-84],[430,-32],[258,-73]]);
      battery(p);
    },
    labels(s) {
      text("DURACELL",-128*s,-156,65,11,white,-.065*s);
      text(number,-254*s,-83,31,20,white,-.075*s);
      gulf(p,-181*s,-107,13);
      text("Stephens",143*s,-81,64,16,white,.065*s);
      text("P U R E S T R E A M",32*s,-42,55,6.5);
      text("KOMATSU",-442*s,-154,66,12);
      text("Dorilton",383*s,-52,55,13);
      text("V E N T U R E S",383*s,-44,37,5.5);
    },
    pod(s) {
      ctx.save();ctx.scale(s,1);
      shape(navy,[[-231,-74],[-59,-109],[71,-111],[37,-77],[-116,-61]]);
      shape(blue,[[-231,-61],[-130,-84],[-75,-99],[61,-111],[25,-81],[-102,-50]]);
      shape("#3679d5",[[-212,-68],[-56,-96],[-1,-102],[-62,-90]]);
      shape(white,[[-246,-65],[-175,-55],[-113,-51],[-174,-57]]);
      shape("#e11c29",[[-223,-65],[-175,-58],[-135,-54],[-175,-60]]);
      shape("#da2132",[[17,-99],[22,-105],[26,-102],[31,-106],[35,-100],[31,-101],[27,-98],[22,-101]]);
      ctx.restore();
      text("MYPROTEIN",-23*s,-100,68,10.5,white,-.047*s);
      text("KOMATSU",-82*s,-70,118,24,white,-.124*s);
    },
    top(s) {
      rect(carbon,-500,0,952,201);
      shape(navy,[[-285,8],[-152,0],[45,0],[83,73],[0,118],[-206,58]]);
      shape(blue,[[-223,105],[-126,99],[37,69],[66,96],[0,125],[-147,140]]);
      shape(white,[[75,1],[94,49],[210,38],[424,17],[387,2]]);
      shape("#dc2028",[[81,2],[94,51],[217,39],[431,16],[390,12],[199,38],[98,49]]);
      shape(blue,[[20,0],[56,33],[117,45],[226,34],[420,14],[424,0]]);
      rect("#ca7346",-89,0,44,20);
      for(let i=0;i<9;i++)rect("#63301c",-86+3*i,0,1.15,19);
      ctx.save();ctx.scale(1,s);
      text("PUMA",-7,s*88,34,9,white,s<0 ? Math.PI : 0);
      ctx.restore();
    },
    nose() {
      text("W",0,184,35,24);
      text(number,0,233,43,38,white,0,1.6);
      gulf(p,0,274,15);
      text("Stephens",0,306,39,11);
      text("KRAKEN",0,331,36,11);
      text("DURACELL",0,354,36,10);
      for(const y of [379,385,391])rect(white,-16,y,32,2.7);
      for(const s of [-1,1]) {
        text("KOMATSU",109*s,353,85,16);
        text("KRAKEN",107*s,427,74,17);
      }
    }
  };
  // A524
  if(team.name==="Alpine")return {
    side() {
      rect(carbon,-504,-225,982,234);
      shape("#243569",[[-235,-79],[-184,-125],[-125,-160],[-101,-146],[-165,-88]]);
      shape(cyan,[[-242,-72],[-202,-124],[-140,-150],[-158,-121],[-199,-81]]);
      shape(sea,[[-196,-90],[-163,-140],[-122,-154],[-161,-97]]);
      shape(pink,[[-278,-72],[-213,-128],[-160,-143],[-194,-85]]);
      shape(white,[[-236,-89],[-207,-124],[-201,-125],[-181,-81],[-195,-84],[-205,-111],[-219,-89]]);
      shape(white,[[-246,-99],[-200,-106],[-193,-102],[-240,-96]]);
      shape(cyan,[[97,-127],[204,-102],[356,-71],[288,-77],[160,-107]]);
      shape(pink,[[112,-117],[265,-89],[373,-65],[243,-90]]);
    },
    labels(s) {
      text("E-TECH",-110*s,-162,51,12);
      dot(white,-87*s,-134,10);
      dot("#12844c",-87*s,-134,8.6);
      rect(white,-120*s-29,-140,59,12);
      text("Castrol",-120*s,-134,53,15,"#cc172c");
      text(number,-261*s,-82,31,22,white,-.11*s,2.1);
      text("A L P I N E",117*s,-89,56,10,white,.075*s);
      text("INFINOX",218*s,-66,41,9,white,.12*s);
      text("QATAR AIRWAYS",-446*s,-131,64,11,white);
      text("Microsoft",385*s,-49,38,10);
      for(const [i,c] of ["#f45435","#79be39","#00a9e8","#fbb834"].entries())
        rect(c,357*s+(i%2)*4.5-4,-53+(i>>1)*4.5,4.1,4.1);
    },
    pod(s) {
      ctx.save();ctx.scale(s,1);
      rect(carbon,-250,-110,309,79);
      shape("#691332",[[-206,-65],[-137,-99],[62,-101],[9,-52],[-132,-47]]);
      shape(pink,[[-161,-72],[-119,-98],[24,-99],[4,-86],[38,-62],[-121,-54]]);
      ctx.restore();
      ctx.save();ctx.translate(-64*s,-76);ctx.rotate(-s*.085);
      ctx.transform(1,0,-.12,1,0,0);
      bwt(p,0,0,115,44);
      ctx.restore();
      text("ultimate",11*s,-101,35,9);
      text("MAPFRE",-71*s,-46,49,9);
    },
    top(s) {
      rect(carbon,-500,0,952,201);
      shape(pink,[[-264,0],[-198,0],[-170,68],[-206,65]]);
      shape(cyan,[[-201,0],[-141,0],[-125,66],[-160,64]]);
      shape(blue,[[-95,36],[21,44],[43,73],[-45,78],[-129,62]]);
      shape(pink,[[83,0],[143,44],[261,34],[420,15],[381,0]]);
      shape(cyan,[[80,0],[117,26],[207,33],[407,14],[414,0]]);
      shape(sea,[[117,3],[151,22],[256,27],[396,13],[393,6]]);
      ctx.save();ctx.scale(1,s);
      text("ultimate",7,s*91,52,11,white,s<0 ? Math.PI : 0);
      ctx.restore();
    },
    nose() {
      text("A",0,172,29,24);
      text("ALPINE",0,200,52,12);
      text(number,0,241,47,42,white,0,2.1);
      bwt(p,0,279,39,19);
      text("Renault",0,308,39,10);
      text("PIRELLI",0,333,37,11);
      text("E-TECH",0,358,31,10);
      text("A",0,393,18,20);
      for(const s of [-1,1]) {
        ctx.save();ctx.scale(s,1);
        shape(pink,[[42,339],[180,340],[170,380],[124,388],[53,381]]);
        shape("#6f4590",[[43,369],[158,369],[151,375],[51,380]]);
        ctx.restore();
        bwt(p,105*s,357,97,24);
        text("ALPINE",109*s,426,82,17);
      }
    }
  };
  // AMR24
  if(team.name==="Aston")return {
    side() {
      rect(carbon,-504,-225,982,234);
      shape(team.body,[[-321,-96],[-167,-172],[-68,-198],[67,-129],[125,-128],
        [335,-60],[132,-104],[17,-110],[-108,-88],[-251,-76]]);
      shape("#079090",[[-311,-108],[-189,-157],[-99,-179],[-143,-152],[-236,-123]]);
      shape(team.band,[[-325,-115],[-101,-191],[-208,-157]]);
      shape(team.band,[[95,-109],[240,-86],[323,-70],[229,-86]]);
    },
    labels(s) {
      text("ASTON MARTIN",-149*s,-138,99,12,white,-.139*s);
      text("BOMBARDIER",-91*s,-168,41,8);
      text(number,-229*s,-84,32,21,white,-.1*s);
      valvoline(ctx,p,-119*s,-102,49,10);
      text("EPOS",147*s,-88,39,9);
      text("AVA",383*s,-48,30,11);
      text("TRADE",383*s,-41,29,6);
      text("NETAPP",-447*s,-134,42,10);
    },
    pod(s) {
      ctx.save();ctx.scale(s,1);
      rect(carbon,-250,-110,311,78);
      shape(team.body,[[-232,-63],[-154,-94],[-127,-107],[58,-111],[51,-98],[4,-85],
        [-22,-68],[-51,-59],[-89,-56],[-165,-58]]);
      shape(team.band,[[-257,-65],[-173,-53],[61,-52],[1,-51],[-145,-51],[-195,-56]]);
      ctx.restore();
      ctx.save();ctx.translate(-82*s,-73.5);ctx.rotate(-.074*s);
      aramco(ctx,0,0,118,17.3);
      ctx.restore();
      text("BOSS",4*s,-91,46,12);
      text("EPOS",-173*s,-76,33,8,white,-.1*s);
      text("Cognizant",0,-44,71,11);
    },
    top(s) {
      rect(carbon,-500,0,952,201);
      shape(team.body,[[-310,0],[-170,34],[-30,55],[74,59],[99,38],[232,27],[406,13],[420,0]]);
      shape(team.band,[[-323,10],[-79,35],[-114,34]]);
      shape(team.band,[[107,43],[216,30],[415,15],[366,16],[176,32]]);
      shape(team.body,[[-261,62],[-75,69],[43,83],[44,112],[-85,117]]);
      ctx.save();ctx.scale(1,s);
      text("SentinelOne",4,s*86,66,10,white,s<0 ? Math.PI : 0);
      ctx.restore();
    },
    nose() {
      text("Cognizant",0,173,66,13);
      text("Bombardier",0,189,50,8);
      text(number,0,228,52,42,white,0,1.4,carbon);
      text("NexGen",0,268,48,12);
      text("VELOCITY",0,281,43,8);
      text("BLACK",0,289,31,7);
      text("servicenow",0,303,43,8);
      text("NetApp",0,316,41,11);
      text("Regent",0,328,35,9);
      text("SEVEN SEAS CRUISES",0,336,31,4);
      rect(white,-17,342,34,2.8);
      text("PIRELLI",0,349,33,9);
      shape(white,[[-16,356],[-8,356],[0,364],[8,356],[16,356],[4,370],[-4,370]]);
      shape("#dd1735",[[-14,357],[-8,357],[2,369],[-4,369]]);
      shape("#00a3d9",[[8,357],[14,357],[4,369],[-2,369]]);
      text("Valvoline",0,375,29,8);
      astonWings(p,0,396,27,8);
      rect(white,-5,405,10,6);
      rect("#cb132d",-.85,405,1.7,6);
      rect("#cb132d",-5,407.3,10,1.4);
      for(const s of [-1,1])aramco(ctx,s*106,363,143,38);
    }
  };
  // RP19
  if(team.name==="Racing Point")return {
    side() {
      rect(team.body,-504,-225,982,234);
      shape("#f9c3dd",[[-287,-76],[-103,-123],[56,-96],[226,-77],[31,-56]]);
      shape("#d61173",[[-272,-88],[-150,-112],[207,-112],[42,-93],[-101,-95]]);
      shape("#0d2355",[[-305,-95],[-154,-178],[-77,-180],[-45,-151],
        [9,-126],[-99,-112],[-262,-78]]);
      shape("#0a4488",[[-237,-94],[-127,-128],[-85,-130],[-149,-115]]);
      shape(white,[[-237,-66],[72,-113],[233,-97],[128,-93],[-4,-98],[-97,-83]]);
      rect(white,336,-98,131,88);
      rect("#e30c78",351,-22,119,3);
    },
    labels(s) {
      text("SportPesa",-131*s,-141,82,18,white,-.082*s);
      text("BOMBARDIER",-91*s,-173,42,8);
      text(number,-199*s,-128,32,24,"#d61173",-.28*s,3.6,white);
      text("NEC",98*s,-106,42,12,marine);
      text("JCB",4*s,-57,25,9,carbon);
      rect("#f7bd26",-444*s-28,-151,56,27);
      rect(carbon,-444*s-26,-149,52,23);
      text("JCB",-444*s,-136,49,22);
      text("telcel",-444*s,-109,44,12);
      bwt(p,385*s,-45,43,14);
    },
    pod(s) {
      ctx.save();ctx.scale(s,1);
      shape(white,[[-207,-56],[-177,-85],[-86,-98],[22,-101],[8,-48]]);
      shape("#cb0b69",[[-7,-48],[10,-79],[48,-106],[68,-107],[21,-49]]);
      ctx.restore();
      bwt(p,-64*s,-75,108,39);
      const seal=-64*s-73;
      dot(white,seal,-75,16);
      dot(marine,seal,-75,13.5);
      dot(white,seal,-75,10.5);
      dot(marine,seal-2,-74,7);
      text("Acronis",-186*s,-78,38,10,marine);
      text("UNIVA",-186*s,-65,32,8,marine);
      text("Claro",-33*s,-102,34,11,"#cf105e");
    },
    top(s) {
      rect(team.body,-501,0,956,204);
      rect(carbon,-502,0,104,203);
      shape(marine,[[-303,0],[-121,48],[-52,34],[-69,0]]);
      shape("#d81476",[[-233,81],[-89,63],[49,72],[32,84]]);
      shape(white,[[96,39],[222,35],[424,17],[279,26]]);
      rect(marine,321,39,76,146);
      rect(white,396,32,61,150);
    },
    nose() {
      text("SportPesa",0,183,59,13,marine);
      bwt(p,0,218,54,19);
      text("NEC",0,241,43,15,carbon);
      text("CANADA LIFE",0,259,44,10,carbon);
      text("Infinitum",0,276,43,11,marine);
      text("JCB",0,295,28,11,carbon);
      text("BOMBARDIER",0,312,38,9,carbon);
      text(number,0,346,31,34,"#c1025b");
      for(const s of [-1,1]) {
        text("SportPesa",111*s,359,117,18);
        bwt(p,s*96,430,78,19);
      }
    }
  };
  // C43
  if(team.name==="Alfa")return {
    side() {
      rect(carbon,-506,-223,984,234);
      shape(team.body,[[-335,-64],[-324,-137],[-92,-205],[-37,-147],
        [-107,-115],[-132,-54],[-238,-46]]);
      shape("#c91631",[[-217,-120],[-98,-184],[-82,-157]]);
      shape(white,[[-311,-98],[-190,-145],[-85,-185],[-116,-169],[-193,-143]]);
      shape(team.body,[[25,-141],[96,-141],[265,-95],[383,-52],[268,-85],[108,-109],[23,-99]]);
      shape(white,[[134,-108],[226,-94],[372,-60],[210,-98]]);
    },
    labels(s) {
      // Four leaves set above the exhaust louvres on the engine cover.
      for(const dx of [-1,1])for(const dy of [-1,1]) {
        dot(white,-107*s+dx*5.7,-146+dy*5.6,6.7);
      }
      for(const dx of [-1,1])for(const dy of [-1,1]) {
        dot("#018447",-107*s+dx*5.7,-146+dy*5.6,5.9);
      }
      text("Alfa Romeo",-150*s,-119,102,18.5,white,-.16*s);
      text(number,-246*s,-82,28,21,white,-.22*s);
      // The forward-facing inlet shares the side projection to x = 71.
      // Keep the lettering entirely on the monocoque ahead of it.
      text("Accelleron",113*s,-83,55,11);
      text("AximTrade",191*s,-76,56,11,white,.13*s);
      text("SINGHA",-443*s,-124,48,12);
      text("Stake",386*s,-48,47,15);
      text("AMX",365*s,-35,28,6.5);
    },
    pod(s) {
      ctx.save();ctx.scale(s,1);
      rect(carbon,-242,-109,304,73);
      shape(team.body,[[-249,-56],[-249,-110],[-76,-109],[-135,-50],[-194,-51]]);
      shape("#ce1233",[[-247,-60],[-238,-73],[-122,-72],[-137,-65]]);
      ctx.restore();
      text("Stake",-30*s,-79,97,32,white,-.107*s);
      text("sensetime",-152*s,-73,42,9,white,-.09*s);
      text("MARELLI",-96*s,-46,32,6);
      text("P I R E L L I",-35*s,-42,33,6);
    },
    top(s) {
      rect(carbon,-500,0,952,201);
      shape(team.body,[[-316,0],[-237,53],[-109,46],[-19,20],[23,28],
        [89,42],[199,38],[418,17],[434,0]]);
      shape(team.body,[[-261,61],[-156,48],[-105,77],[-159,126],[-254,96]]);
      shape(white,[[11,23],[174,40],[361,23],[422,17],[218,36],[92,35]]);
      shape(white,[[-222,60],[-149,38],[-129,41],[-164,44]]);
      ctx.save();ctx.scale(1,s);
      text("AMX",5,s*93,47,14,white,s<0 ? Math.PI : 0);
      ctx.restore();
    },
    nose() {
      text("Alfa Romeo",0,171,67,15);
      text(number,0,217,46,37);
      text("Accelleron",0,255,48,11);
      text("PIRELLI",0,279,40,11);
      text("SINGHA",0,302,37,11);
      text("Stake",0,327,36,15);
      text("sensetime",0,348,34,9);
      rect(white,-6,366,12,51);
      rect(white,-16,382,32,10);
      for(const s of [-1,1]) {
        text("CryptoDATA",s*114,352,93,14);
        text("Wispr",s*105,376,62,13);
      }
    }
  };
  // AT04
  if(team.name==="AlphaTauri")return {
    side() {
      rect(carbon,-505,-224,982,232);
      rect(team.band,-339,-200,630,129);
      shape(team.body,[[-322,-93],[-309,-150],[-157,-191],[-90,-199],
        [-79,-125],[-129,-87],[-166,-80],[-205,-98]]);
      shape(team.body,[[38,-120],[103,-129],[313,-86],[366,-65],[55,-93]]);
      rect(team.accent,29,-55,72,14);
      for(const [i,c] of ["#008655",white,team.accent].entries())rect(c,352+i*26,-63,26,3);
      // The pale disc and the charging silhouette continue onto the
      // outer flank below the louvres.
      crest(ctx,p,team);
    },
    labels(s) {
      text(number,-199*s,-122,29,22,team.band,-.14*s);
      text("HONDA",-228*s,-80,56,12);
      text("A L P H A T A U R I   F A S H I O N",130*s,-95,93,7,team.band,.02*s);
      text("ORLEN",67*s,-48,37,9);
      text("FLEXBOX",388*s,-40,61,12);
      rect("#f08c31",390*s-1,-52,2.2,22);
      text("ALPHATAURI",-445*s,-148,62,10);
      text("Rapid",-447*s,-117,42,11);
    },
    pod(s) {
      ctx.save();ctx.scale(s,1);
      shape(team.band,[[-241,-56],[-176,-97],[-77,-110],[58,-110],[35,-52],[-92,-45]]);
      rect(team.accent,-15,-53,74,17);
      ctx.beginPath();ctx.rect(-237,-111,285,67);ctx.clip();
      crest(ctx,p,team);
      ctx.restore();
      ctx.save();
      ctx.translate(-36*s,-72);ctx.rotate(-s*.089);
      word(ctx,"ALPHA",-31,0,60,24,false);
      word(ctx,"TAURI",26,0,54,24,true);
      ctx.restore();
      text("ORLEN",20*s,-45,46,11);
    },
    top(s) {
      rect(carbon,-500,0,957,204);
      rect(team.band,-310,0,393,160);
      shape(team.body,[[-300,0],[-223,65],[-131,98],[-111,0]]);
      shape(team.body,[[3,0],[50,50],[133,41],[278,27],[429,14],[437,0]]);
      shape(team.accent,[[73,58],[133,38],[179,37],[97,48]]);
      ctx.save();ctx.scale(1,s);
      text("AT",31,s*91,41,26,white,s<0 ? Math.PI : 0);
      ctx.restore();
    },
    nose() {
      text(number,0,218,44,38,team.band);
      for(const [y,t] of [[264,"FLEXBOX"],[288,"ALPHATAURI"],[302,"Rapid"],
        [324,"PIRELLI"],[347,"ORLEN"],[375,"HRC"],[397,"AT"]])
        text(t,0,y,34,t==="AT"?16:10,t==="ORLEN"?team.accent:team.band);
      word(ctx,"ALPHA",-112,381,115,99,false);
      word(ctx,"TAURI",115,381,113,99,true);
    }
  };
  return null;
}

// The DRS cell is seen from both sides of the wing. Centre the marks
// on the flat section, clear of the outboard return on both endplates.
export function seasonFlap(ctx,p,name) {
  const {shape,text,rect}=p;
  if(name==="Alfa") {
    rect(white,-250,-32,500,64);
    shape("#00945a",[[-256,-32],[-145,-32],[-164,32],[-256,32]]);
    shape("#da1430",[[146,-32],[256,-32],[256,32],[127,32]]);
    text("Alfa Romeo",0,2,245,47,carbon);
  } else if(name==="Aston") {
    rect("#009ed5",-251,-32,502,64);
    shape("#009878",[[-4,32],[12,-32],[251,-32],[251,32]]);
    aramco(ctx,0,0,313,47);
  } else if(name==="AlphaTauri") {
    rect("#dd142e",-178,-32,356,64);
    shape(white,[[-157,-4],[-121,-18],[-93,-16],[-86,-1],[-115,-5],[-115,17],[-126,17]]);
    text("ORLEN",41,0,214,48);
  } else if(name==="Williams") {
    word(ctx,"W I L L I A M S",0,0,315,29,false);
  } else if(name==="Alpine") {
    rect(pink,-237,-32,474,64);
    bwt(p,0,0,254,54);
  } else if(name==="Racing Point") {
    rect("#0b2161",-246,-32,492,64);
    text("SportPesa",0,0,319,46);
  } else return false;
  return true;
}
