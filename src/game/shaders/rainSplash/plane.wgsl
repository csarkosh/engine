
fn splashMapY(t:vec2<i32>)->f32{return textureLoad(splashMap,clamp(t,vec2<i32>(0),vec2<i32>(${rainMapLastTexel})),0).r;}
fn splashFlat(a:f32,b:f32)->bool{return abs(a-b)<=max(${splashPlaneAbs},${splashPlaneRel}*max(abs(a),abs(b)));}
fn splashRise(h0:f32,t:vec2<i32>,s:vec2<i32>,f:f32)->vec2<f32>{
  let n1=splashMapY(t+s);
  let a1=n1-h0;
  if(splashFlat(a1,splashMapY(t+2*s)-n1)){return vec2<f32>(a1*f,1.0);}
  let b0=splashMapY(t-s);
  let b1=h0-b0;
  let keep=step(-${splashPlaneDrop},a1);
  if(splashFlat(b1,b0-splashMapY(t-2*s))){return vec2<f32>(b1*f,keep);}
  return vec2<f32>(0.0,keep);
}
fn splashPlane(c:vec2<f32>,h0:f32)->vec2<f32>{
  let t=vec2<i32>(clamp(c,vec2<f32>(0.0),vec2<f32>(${rainMapLast})));
  let o=c-(vec2<f32>(t)+0.5);
  let sx=select(-1,1,o.x>=0.0);
  let sz=select(-1,1,o.y>=0.0);
  let u=splashRise(h0,t,vec2<i32>(sx,0),abs(o.x));
  let v=splashRise(h0,t,vec2<i32>(0,sz),abs(o.y));
  return vec2<f32>(h0+u.x+v.x,u.y*v.y);
}
