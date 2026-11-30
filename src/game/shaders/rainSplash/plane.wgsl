
fn splashMapY(t:vec2<i32>)->f32{return textureLoad(splashMap,clamp(t,vec2<i32>(0),vec2<i32>(${rainMapLastTexel})),0).r;}
fn splashFlat(a:f32,b:f32,tol:f32)->bool{return abs(a-b)<=max(tol,${splashPlaneRel}*max(abs(a),abs(b)));}
fn splashRise(h0:f32,t:vec2<i32>,s:vec2<i32>,f:f32,tol:f32,lim:f32,drop:f32)->vec2<f32>{
  let n1=splashMapY(t+s);
  let n2=splashMapY(t+2*s);
  let b0=splashMapY(t-s);
  let a1=n1-h0;
  let a2=n2-n1;
  let b1=h0-b0;
  let back=splashFlat(b1,b0-splashMapY(t-2*s),tol)&&abs(b1)<=lim;
  let ahead=splashFlat(a2,splashMapY(t+3*s)-n2,tol)&&abs(a2)<=lim;
  if(back&&ahead&&!splashFlat(b1,a2,tol)){
    let x=(a1-a2)/(b1-a2);
    if(x>=0.0&&x<=1.0){
      let yb=h0+b1*f;
      let ya=n1-(1.0-f)*a2;
      return vec2<f32>(select(max(yb,ya),min(yb,ya),b1>a2)-h0,1.0);
    }
  }
  if(splashFlat(a1,a2,tol)&&abs(a1)<=lim){return vec2<f32>(a1*f,1.0);}
  let keep=step(-drop,a1);
  if(back){return vec2<f32>(b1*f,keep);}
  return vec2<f32>(0.0,keep);
}
fn splashPlane(c:vec2<f32>,h0:f32,w:f32)->vec2<f32>{
  let t=vec2<i32>(clamp(c,vec2<f32>(0.0),vec2<f32>(${rainMapLast})));
  let o=c-(vec2<f32>(t)+0.5);
  let sx=select(-1,1,o.x>=0.0);
  let sz=select(-1,1,o.y>=0.0);
  let ulp=1.5*exp2(floor(log2(max(abs(h0),1.0)))-10.0);
  let tol=max(${splashPlaneAbs},ulp);
  let drop=max(${splashPlaneDrop},ulp);
  let lim=${splashPlaneSlope}*w+ulp/1.5;
  let u=splashRise(h0,t,vec2<i32>(sx,0),abs(o.x),tol,lim,drop);
  let v=splashRise(h0,t,vec2<i32>(0,sz),abs(o.y),tol,lim,drop);
  return vec2<f32>(h0+u.x+v.x,u.y*v.y);
}
