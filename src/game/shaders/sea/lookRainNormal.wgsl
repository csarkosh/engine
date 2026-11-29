let wRainDx=dpdx(input.worldPos.xz);
let wRainDy=dpdy(input.worldPos.xz);
let wRainLod=seaRainFarLod(sqrt(length(wRainDx)*length(wRainDy)));
if(material.waterRain>0.0){
  let wRs=waterRainSlope(input.worldPos.xz)*(1.0-smoothstep(0.0,1.0,wRainLod))+seaRainFarSlope(input.worldPos.xz,${rainTime},wRainLod);
  N=normalize(N+vec3<f32>(wRs.x,0.0,wRs.y)*material.waterRain);
}
