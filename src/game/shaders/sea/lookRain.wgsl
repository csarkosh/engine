const SEA_RAIN_FAR_CELL:f32=${cell};
const SEA_RAIN_FAR_PIXELS:f32=${pixels};
const SEA_RAIN_FAR_LIFE:f32=${life};
const SEA_RAIN_FAR_RADIUS:f32=${radius};
const SEA_RAIN_FAR_RIM:f32=${rim};
const SEA_RAIN_FAR_GAIN:f32=${gain};
fn seaRainFarLod(pixel:f32)->f32{
  return max(log2(SEA_RAIN_FAR_PIXELS*pixel/SEA_RAIN_FAR_CELL),0.0);
}
fn seaRainFarRing(xz:vec2<f32>,cell:f32,t:f32,seed:f32)->vec2<f32>{
  let p=xz/cell;
  let c=floor(p);
  let h=c-512.0*floor(c/512.0)+vec2<f32>(seed,1.7*seed);
  let run=t/SEA_RAIN_FAR_LIFE+waterSkinHash(h);
  let cycle=floor(run)-64.0*floor(floor(run)/64.0);
  let age=fract(run);
  let k=h+vec2<f32>(13.0*cycle,7.0*cycle);
  let centre=vec2<f32>(waterSkinHash(k+vec2<f32>(37.0,0.0)),waterSkinHash(k+vec2<f32>(0.0,91.0)))*(1.0-2.0*SEA_RAIN_FAR_RADIUS)+SEA_RAIN_FAR_RADIUS;
  let shown=step(waterSkinHash(k+vec2<f32>(5.0,3.0)),0.4+0.6*clamp(material.waterRain*2.0,0.0,1.0));
  let d=p-c-centre;
  let dist=length(d);
  let x=(dist-SEA_RAIN_FAR_RADIUS*age)/(SEA_RAIN_FAR_RIM*(0.5+age));
  return d/max(dist,0.0001)*2.3316*x*exp(-x*x)*(1.0-age)*smoothstep(0.0,0.1,age)*shown;
}
fn seaRainFarSlope(xz:vec2<f32>,t:f32,lod:f32)->vec2<f32>{
  let l0=floor(lod);
  let cell=SEA_RAIN_FAR_CELL*exp2(l0);
  let a=seaRainFarRing(xz,cell,t,11.0*l0);
  let b=seaRainFarRing(xz,2.0*cell,t,11.0*l0+11.0);
  return mix(a,b,lod-l0)*smoothstep(0.0,1.0,lod)*SEA_RAIN_FAR_GAIN;
}
