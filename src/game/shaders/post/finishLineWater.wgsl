// The line under the water in the chain's far softening (lineWaterCore.wgsl): a pixel's place in the world, rebuilt as the ground cloud's march
// rebuilds it (the camera's forward plus the pixel's place across the view, at the depth along the forward), handed to the rule. The sky is none.
fn lineUnder(uv:vec2<f32>)->vec3<f32>{
  let d=farDepth(uv);
  if(d>=FAR_SOFT_SKY){return vec3<f32>(0.0,0.0,1.0);}
  let ndc=uv*2.0-1.0;
  return lineWater(u.farEye+(u.farForward+ndc.x*u.farRight+ndc.y*u.farUp)*d);
}
