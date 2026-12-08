// Lights in the air: up to ${most} lights (a row of three vec4s each) glow in the air and tint the fog. k: count, scatter, fog, lobe.
struct AirLight{p:vec4<f32>,n:vec4<f32>,c:vec4<f32>}
struct AirLights{k:vec4<f32>,l:array<AirLight,${most}>}
@group(0)@binding(${binding})var<uniform>air:AirLights;
// One light at a point of the air: inverse square over its soft radius; a facing light lights only its own side.
fn airLightAt(x:vec3<f32>,l:AirLight)->f32{
  let v=x-l.p.xyz; let r2=dot(v,v);
  var w=1.0;
  if(l.n.w>0.5){ let o=dot(v,l.n.xyz); if(o<=0.0){return 0.0;} w=mix(1.0,o*inverseSqrt(max(r2,1.0e-4)),air.k.w); }
  return l.c.w*w/(r2+l.p.w*l.p.w);
}
// The same summed along a ray through even air, in closed form over the stretch [s0,s1] of the ray on the light's side.
fn airLightAir(ro:vec3<f32>,rd:vec3<f32>,t:f32,l:AirLight)->f32{
  var s0=0.0; var s1=t; var w=1.0;
  let q=l.p.xyz-ro; let b=dot(q,rd);
  let h=sqrt(max(dot(q,q)-b*b,0.0)+l.p.w*l.p.w);
  if(l.n.w>0.5){
    let c0=-dot(q,l.n.xyz); let c1=dot(rd,l.n.xyz);
    if(abs(c1)<1.0e-4){ if(c0<=0.0){return 0.0;} } else { let sc=-c0/c1; if(c1>0.0){s0=max(s0,sc);}else{s1=min(s1,sc);} }
    if(s1<=s0){return 0.0;}
    let sm=b+h*tan(0.5*(atan((s0-b)/h)+atan((s1-b)/h)));
    let m=rd*sm-q;
    w=mix(1.0,max(dot(m,l.n.xyz),0.0)*inverseSqrt(max(dot(m,m),1.0e-4)),air.k.w);
  }
  return l.c.w*w*(atan((s1-b)/h)-atan((s0-b)/h))/h;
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
      g+=l.c.rgb*airLightAt(x,l);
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
    sum+=l.c.rgb*airLightAir(u.farEye,rd,t,l);
  }
  return sum;
}
