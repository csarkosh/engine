if(material.waterRain>0.0){
  let wRs=waterRainSlope(input.worldPos.xz);
  N=normalize(N+vec3<f32>(wRs.x,0.0,wRs.y)*material.waterRain);
}
