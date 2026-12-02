// The line under the water in the pass of the tier with no chain (lineWaterCore.wgsl): a pixel's place in the world from its own distance and
// the camera's basis (`u.lineEye`, `u.lineForward`, and `u.lineRight` and `u.lineUp` each at the half view's tangent, as the chain's are), the
// pixel's row counted down from the top. The sky is none. `lineSwayAt` is the pixel the line is read from, `lineKeepAt` the share of it kept.
fn lineUnder(at:vec2<i32>)->vec3<f32>{
  let inv=lineInverse(at);
  if(inv<=1.0/LINE_SKY){return vec3<f32>(0.0,0.0,1.0);}
  let size=vec2<f32>(textureDimensions(sceneDepth));
  let ndc=vec2<f32>((f32(at.x)+0.5)/size.x*2.0-1.0,1.0-(f32(at.y)+0.5)/size.y*2.0);
  return lineWater(u.lineEye+(u.lineForward+ndc.x*u.lineRight+ndc.y*u.lineUp)/inv);
}
fn lineSwayAt(at:vec2<i32>)->vec2<i32>{
  let w=lineUnder(at);
  return at+vec2<i32>(i32(round(w.x)),i32(round(-w.y)));
}
fn lineKeepAt(at:vec2<i32>)->f32{
  return lineUnder(at).z;
}
