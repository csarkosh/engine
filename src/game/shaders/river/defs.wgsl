
const WATER_F0:f32=0.02;
const WATER_F0_FACTOR:f32=${splitRatio};
const WATER_HORIZON:f32=0.02;
const RIVER_SOFT:f32=${soft};
const RIVER_BAR_AT:f32=${barAt};
const RIVER_BAR_HALF:f32=${barHalf};
const RIVER_FLOW_PERIOD:f32=${flowPeriod};
const RIVER_TILE_BIG:f32=${tileBig};
const RIVER_TILE_FINE:f32=${tileFine};
const RIVER_STAND_LAMBDA:f32=${standLambda};
const RIVER_REACH_FADE:f32=${reachFade};
const RIVER_TREE_EDGE:f32=${treeEdge};
const RIVER_TREE_DARK:f32=${treeDark};
const RIVER_BODY_FAR:f32=${bodyFar};
const RIVER_TREE_CALM:f32=${treeCalm};
const RIVER_TREE_CALM_FROM:f32=${treeCalmFrom};
const RIVER_TREE_CALM_TO:f32=${treeCalmTo};
const RIVER_BIN_AT0:f32=${bin0};
const RIVER_BIN_AT1:f32=${bin1};
const RIVER_BIN_AT2:f32=${bin2};
const RIVER_BIN_AT3:f32=${bin3};
const RIVER_BIN_AT4:f32=${bin4};
const RIVER_TREE_SETBACK:f32=${treeSetback};
const RIVER_TREE_ESTUARY:f32=${treeEstuary};
const RIVER_EDGE_SOFT:f32=${edgeSoft};
const RIVER_DEPTH_FLOOR:f32=${depthFloor};
const RIVER_SCATTER:f32=${scatter};
const RIVER_SEA_SKY:f32=${seaSky};
const RIVER_TREE_SOFT:f32=${treeSoft};
const RIVER_TREE_ESTUARY_SHARE:f32=${treeEstuaryShare};
const RIVER_FAR_RIPPLE:f32=${farRipple};
const RIVER_FAR_FROM:f32=${farFrom};
const RIVER_FAR_TO:f32=${farTo};
const RIVER_DEEP_FROM:f32=${deepFrom};
const RIVER_DEEP_TO:f32=${deepTo};
const RIVER_OPACITY_K:f32=${opacityK};
const RIVER_FOAM_SCALE:f32=${foamScale};
const RIVER_FOAM_AMOUNT:f32=${foamAmount};
const RIVER_FOAM_LIGHT:f32=${foamLight};
const RIVER_WET_LINE:f32=${wetLine};
${chop}
const WATER_OCTAVE2_TILE:f32=3.0;
const WATER_OCTAVE2_WEIGHT:f32=0.333;
const WATER_OCTAVE2_DRIFT:f32=0.04;
fn riverStep(t:f32)->f32{
  let u=clamp(t,0.0,1.0);
  return u*u*u*(u*(u*6.0-15.0)+10.0);
}
fn riverPos(d:f32,m:f32)->f32{
  if(d<=-m){return 0.0;}
  if(d>=m){return d;}
  let t=(d+m)/(2.0*m);
  return m*t*t*t*(2.0-t);
}
fn riverCarve(h:f32,bed:f32,a:f32,r:f32,w:f32,ao:f32)->f32{
  if(w<=0.0||r<=0.0||ao>=a+r){return h;}
  let m=w*(1.0-riverStep((ao-a)/r));
  return h-m*riverPos(h-bed,RIVER_SOFT);
}
fn riverGround(top:f32,c0:vec4<f32>,c1:vec4<f32>,c2:vec4<f32>,bar:f32,pool:vec3<f32>,o1:f32,o2:f32)->f32{
  var h=top;
  h=riverCarve(h,c0.x,c0.y,c0.z,c0.w,abs(o1));
  h=riverCarve(h,c1.x,c1.y,c1.z,c1.w,abs(o1));
  var bed2=c2.x;
  if(pool.x!=0.0){
    let w=-pool.y*(o2/pool.z)-0.5;
    bed2-=pool.x*(1.0-riverStep(abs(w)));
  }
  h=riverCarve(h,bed2,c2.y,c2.z,c2.w,abs(o2));
  if(c2.w>0.0&&c2.z>0.0&&bar!=0.0){
    let tau=(abs(o2)-c2.y)/c2.z;
    if(tau<1.0){
      let p=(tau-RIVER_BAR_AT)/RIVER_BAR_HALF;
      h+=bar*(1.0-riverStep(abs(p)));
    }
  }
  return h;
}
fn riverTreeSky(h:vec4<f32>,h4:f32,toBank:f32,k:f32)->f32{
  var s=h.x/((toBank+RIVER_BIN_AT0)/k);
  s=max(s,h.y/((toBank+RIVER_BIN_AT1)/k));
  s=max(s,h.z/((toBank+RIVER_BIN_AT2)/k));
  s=max(s,h.w/((toBank+RIVER_BIN_AT3)/k));
  return max(s,h4/((toBank+RIVER_BIN_AT4)/k));
}
fn riverHorizonNormal(n:vec3<f32>,view:vec3<f32>)->vec3<f32>{
  var r=reflect(-view,n);
  if(r.y>=WATER_HORIZON){return n;}
  let xz=length(r.xz);
  if(xz<1.0e-4){
    r=vec3<f32>(0.0,1.0,0.0);
  }else{
    let k=sqrt(1.0-WATER_HORIZON*WATER_HORIZON)/xz;
    r=vec3<f32>(r.x*k,WATER_HORIZON,r.z*k);
  }
  return normalize(view+r);
}
fn riverHash(p:vec2<f32>)->f32{
  var p3=fract(vec3<f32>(p.xyx)*0.1031);
  p3+=dot(p3,p3.yzx+33.33);
  return fract((p3.x+p3.y)*p3.z);
}
fn riverNoise(p:vec2<f32>)->f32{
  let i=floor(p);
  let f=p-i;
  let u=f*f*(3.0-2.0*f);
  let a=riverHash(i);
  let b=riverHash(i+vec2<f32>(1.0,0.0));
  let c=riverHash(i+vec2<f32>(0.0,1.0));
  let d=riverHash(i+vec2<f32>(1.0,1.0));
  return mix(mix(a,b,u.x),mix(c,d,u.x),u.y);
}
