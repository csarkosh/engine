
fn splashSeaBed(p:vec2<f32>)->f32{
  var ring=0u;
  var q=vec2<f32>(0.0);
  for(var r=0u;r<${ringCount}u;r++){
    let record=bitcast<vec4<f32>>(material.seaRings[r]);
    q=(p-record.xy)/f32(1u<<r);
    ring=r;
    if(all(q>=vec2<f32>(0.0))&&all(q<=vec2<f32>(${ringCells}.0))){break;}
  }
  let c=clamp(q,vec2<f32>(0.0),vec2<f32>(${ringCells}.0));
  let i=vec2<i32>(min(floor(c),vec2<f32>(${ringCells}.0-1.0)));
  let t=c-vec2<f32>(i);
  let layer=i32(ring);
  let d00=textureLoad(seaBed,i,layer,0).r;
  let d10=textureLoad(seaBed,i+vec2<i32>(1,0),layer,0).r;
  let d01=textureLoad(seaBed,i+vec2<i32>(0,1),layer,0).r;
  let d11=textureLoad(seaBed,i+vec2<i32>(1,1),layer,0).r;
  return mix(mix(d00,d10,t.x),mix(d01,d11,t.x),t.y);
}
