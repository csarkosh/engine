// Lights in the air: up to ${most} lights (a row of four vec4s each) glow in the air and tint the fog. k: count, scatter, fog, lobe.
// m.x: the reach, metres (0: none): a light's strength falls to nothing at its reach, its inverse square less what that is at the reach, so
// it lights only the air near it. m.y: how fast a shaft widens, metres a metre. A light with a size (s.x, s.y: half its width and height)
// is a shaft: the air in front of an upright rectangle of that size, thrown straight out along its facing as far as the reach.
struct AirLight{p:vec4<f32>,n:vec4<f32>,c:vec4<f32>,s:vec4<f32>}
struct AirLights{k:vec4<f32>,l:array<AirLight,${most}>,m:vec4<f32>}
@group(0)@binding(${binding})var<uniform>air:AirLights;
// One light at a point of the air: inverse square over its soft radius; a facing light lights only its own side.
fn airLightAt(x:vec3<f32>,l:AirLight)->f32{
  let v=x-l.p.xyz; let r2=dot(v,v);
  var w=1.0;
  if(l.n.w>0.5){ let o=dot(v,l.n.xyz); if(o<=0.0){return 0.0;} w=mix(1.0,o*inverseSqrt(max(r2,1.0e-4)),air.k.w); }
  var f=1.0/(r2+l.p.w*l.p.w);
  if(air.m.x>0.0){ f=max(f-1.0/(air.m.x*air.m.x+l.p.w*l.p.w),0.0); }
  return l.c.w*w*f;
}
// The same summed along a ray through even air, in closed form over the stretch [s0,s1] of the ray on the light's side.
fn airLightAir(ro:vec3<f32>,rd:vec3<f32>,t:f32,l:AirLight)->f32{
  var s0=0.0; var s1=t; var w=1.0;
  let q=l.p.xyz-ro; let b=dot(q,rd);
  let d2=max(dot(q,q)-b*b,0.0);
  let h=sqrt(d2+l.p.w*l.p.w);
  // Within the reach alone: the stretch of the ray inside the reach's sphere, and the constant taken off over it.
  var cut=0.0;
  if(air.m.x>0.0){
    let e=air.m.x*air.m.x-d2;
    if(e<=0.0){return 0.0;}
    let half=sqrt(e);
    s0=max(s0,b-half); s1=min(s1,b+half);
    if(s1<=s0){return 0.0;}
    cut=1.0/(air.m.x*air.m.x+l.p.w*l.p.w);
  }
  if(l.n.w>0.5){
    let c0=-dot(q,l.n.xyz); let c1=dot(rd,l.n.xyz);
    if(abs(c1)<1.0e-4){ if(c0<=0.0){return 0.0;} } else { let sc=-c0/c1; if(c1>0.0){s0=max(s0,sc);}else{s1=min(s1,sc);} }
    if(s1<=s0){return 0.0;}
    let sm=b+h*tan(0.5*(atan((s0-b)/h)+atan((s1-b)/h)));
    let m=rd*sm-q;
    w=mix(1.0,max(dot(m,l.n.xyz),0.0)*inverseSqrt(max(dot(m,m),1.0e-4)),air.k.w);
  }
  return l.c.w*w*max((atan((s1-b)/h)-atan((s0-b)/h))/h-cut*(s1-s0),0.0);
}
// How far a shaft goes: the look's reach, or 20 m where it has none.
fn airShaftReach()->f32{ return select(20.0,air.m.x,air.m.x>0.0); }
// A shaft at a point of the air: full over its rectangle and soft only over the last tenth to each edge, so the rectangle holds with rigid edges, which widen as it goes; it thins as it widens
// and fades to nothing at its reach.
fn airShaftAt(x:vec3<f32>,l:AirLight)->f32{
  let v=x-l.p.xyz; let w=dot(v,l.n.xyz); let reach=airShaftReach();
  if(w<=0.0||w>=reach){return 0.0;}
  let side=vec3<f32>(-l.n.z,0.0,l.n.x)*inverseSqrt(max(l.n.x*l.n.x+l.n.z*l.n.z,1.0e-6));
  let up=cross(side,l.n.xyz);
  let hu=l.s.x+air.m.y*w; let hv=l.s.y+air.m.y*w;
  let a=abs(dot(v,side))/hu; let b=abs(dot(v,up))/hv;
  if(a>=1.0||b>=1.0){return 0.0;}
  let f=1.0-w/reach;
  return l.c.w*(1.0-smoothstep(0.9,1.0,a))*(1.0-smoothstep(0.9,1.0,b))*f*f*f*(l.s.x*l.s.y)/(hu*hv);
}
// The stretch `r` of a ray kept where a+b*s is at most `most`.
fn airClip(r:vec2<f32>,a:f32,b:f32,most:f32)->vec2<f32>{
  if(abs(b)<1.0e-5){ return select(r,vec2<f32>(1.0,0.0),a>most); }
  let s=(most-a)/b;
  return select(vec2<f32>(max(r.x,s),r.y),vec2<f32>(r.x,min(r.y,s)),b>0.0);
}
// The same summed along a ray: the stretch of the ray inside the shaft (its four widening sides, its rectangle and its reach) is found
// exactly, then walked in sixteen even steps, so a ray that only crosses the shaft takes its share however thin the crossing.
fn airShaftAir(ro:vec3<f32>,rd:vec3<f32>,t:f32,l:AirLight)->f32{
  let reach=airShaftReach();
  let side=vec3<f32>(-l.n.z,0.0,l.n.x)*inverseSqrt(max(l.n.x*l.n.x+l.n.z*l.n.z,1.0e-6));
  let up=cross(side,l.n.xyz);
  let q=ro-l.p.xyz;
  let w0=dot(q,l.n.xyz); let wd=dot(rd,l.n.xyz);
  let u0=dot(q,side); let ud=dot(rd,side);
  let v0=dot(q,up); let vd=dot(rd,up);
  var r=vec2<f32>(0.0,t);
  r=airClip(r,-w0,-wd,0.0);
  r=airClip(r,w0,wd,reach);
  r=airClip(r,u0-air.m.y*w0,ud-air.m.y*wd,l.s.x);
  r=airClip(r,-u0-air.m.y*w0,-ud-air.m.y*wd,l.s.x);
  r=airClip(r,v0-air.m.y*w0,vd-air.m.y*wd,l.s.y);
  r=airClip(r,-v0-air.m.y*w0,-vd-air.m.y*wd,l.s.y);
  if(r.y<=r.x){return 0.0;}
  let ds=(r.y-r.x)/16.0;
  var sum=0.0;
  for(var i:i32=0;i<16;i++){ sum+=airShaftAt(ro+rd*(r.x+ds*(f32(i)+0.5)),l); }
  return sum*ds;
}
// atmCloudDepth's march, with the light each sample takes from the kept lights gathered as it goes: rgb the light, a the depth.
fn atmCloudLit(ro:vec3<f32>,rd:vec3<f32>,t:f32)->vec4<f32>{
  let count=min(i32(air.k.x),${most});
  if(count<=0){ return vec4<f32>(0.0,0.0,0.0,atmCloudDepth(ro,rd,t)); }
  let reach=min(t,u.atmCloudRange);
  var od=0.0;
  var prev=0.0;
  var lit=vec3<f32>(0.0);
  for(var i:i32=1;i<=ATM_CLOUD_STEPS_MAX;i++){
    if(f32(i)>u.atmCloudSteps){break;}
    let f=f32(i)/u.atmCloudSteps;
    let s=reach*f*f;
    let mid=0.5*(prev+s);
    let x=ro+rd*mid;
    let dens=atmCloudAt(x,mid)*(s-prev);
    var g=vec3<f32>(0.0);
    for(var k:i32=0;k<count;k++){
      let l=air.l[k];
      if(l.s.x>0.0){ g+=l.c.rgb*airShaftAt(x,l); } else { g+=l.c.rgb*airLightAt(x,l); }
    }
    lit+=g*dens*exp(-od);
    od+=dens;
    prev=s;
  }
  return vec4<f32>(lit,od);
}
// The glow of the kept lights along the pixel's own ray, held to 120 m; a sky pixel (d at FAR_SOFT_SKY) gets it up to 120 m.
fn airGlowAt(uv:vec2<f32>,d:f32)->vec3<f32>{
  if(i32(air.k.x)<=0){return vec3<f32>(0.0);}
  let ndc=uv*2.0-1.0;
  let rd=normalize(u.farForward+ndc.x*u.farRight+ndc.y*u.farUp);
  let t=min(d/max(dot(rd,u.farForward),1.0e-4),120.0);
  let count=min(i32(air.k.x),${most});
  var sum=vec3<f32>(0.0);
  for(var k:i32=0;k<count;k++){
    let l=air.l[k];
    if(l.s.x>0.0){ sum+=l.c.rgb*airShaftAir(u.farEye,rd,t,l); } else { sum+=l.c.rgb*airLightAir(u.farEye,rd,t,l); }
  }
  return sum;
}
