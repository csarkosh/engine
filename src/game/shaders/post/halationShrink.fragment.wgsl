// The halation's extract averaged down by a whole number of texels a side (`glowShrink`): a box of exactly SHRINK by SHRINK of its
// texels for each of the small target's, so a wide glow is blurred there with no texel skipped. Its texels are read in linear pairs
// along each axis (a read halfway between two is their mean, weight 2 / SHRINK) and the last alone where SHRINK is odd (weight 1 / SHRINK),
// each pair's place counted from the box's first texel, (SHRINK - 1) / 2 before the centre.
const SHRINK:i32=${shrink};
@group(0)@binding(0)var<uniform>u:U;
@group(0)@binding(1)var postSampler:sampler;
@group(0)@binding(2)var textureSampler:texture_2d<f32>;
fn shrinkOffset(i:i32)->f32{
  return f32(i)-0.5*f32(SHRINK-1)+select(0.0,0.5,i+1<SHRINK);
}
fn shrinkWeight(i:i32)->f32{
  return select(1.0,2.0,i+1<SHRINK)/f32(SHRINK);
}
@fragment fn postFragment(input:PostVertex)->@location(0)vec4<f32>{
  let vUV=input.vUV;
  var blend=vec4<f32>(0.0);
  for(var y:i32=0;y<SHRINK;y+=2){
    for(var x:i32=0;x<SHRINK;x+=2){
      blend+=textureSampleLevel(textureSampler,postSampler,tx(vUV+u.delta*vec2<f32>(shrinkOffset(x),shrinkOffset(y))),0.0)*(shrinkWeight(x)*shrinkWeight(y));
    }
  }
  return blend;
}
