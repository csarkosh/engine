
fn splashSeaAt(xz:vec2<f32>,texel:vec4<f32>)->vec3<f32>{
  if(texel.a>=${seaMarkEdge}){return vec3<f32>(xz.x,texel.r,xz.y);}
  let seaVertex=oceanDisplace(xz${bedArg});
  var onSea=vec3<f32>(xz.x,material.waterLevel,xz.y)+seaVertex.disp;
  onSea.y+=swashLift(xz,swashDepth(xz),seaVertex.disp.y);
  return onSea;
}
