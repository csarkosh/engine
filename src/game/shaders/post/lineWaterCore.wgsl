// The line under the water (`LookFinish.lineWater`), on the tiers whose water is blended over what stands in it and writes no depth: the
// line on a point below the wet line's body (`u.lineWater`: its level, whether it is on, the seconds) goes on a little way under the surface
// and is gone, so that what stands in the water is seen through it and not drawn in ink. `p` is the point's place in the world. Returns how
// far, in pixels, to read the line from beside the point (a sway that grows with the depth, so a line under the surface wavers as the water
// moves) and the share of it kept: all of it at and above the surface, none by LINE_WATER_TAPER metres down, the depth it ends at running in
// slow waves over the water so the line does not stop on a straight cut.
const LINE_WATER_TAPER:f32=0.3;
const LINE_WATER_SWAY:f32=1.5;
fn lineWater(p:vec3<f32>)->vec3<f32>{
  let below=u.lineWater.x-p.y;
  if(u.lineWater.y<0.5||below<=0.0){return vec3<f32>(0.0,0.0,1.0);}
  let t=u.lineWater.z;
  let wave=0.5+0.25*sin(p.x*2.3+p.z*0.9+t*1.6)+0.25*sin(p.z*3.1-p.x*1.4-t*2.2);
  let keep=1.0-smoothstep(0.0,LINE_WATER_TAPER*(0.5+wave),below);
  let s=min(below/LINE_WATER_TAPER,1.0)*LINE_WATER_SWAY;
  return vec3<f32>(sin(p.y*11.0+p.x*1.7+t*2.4)*s,sin(p.y*9.0+p.z*1.9-t*2.0)*s,keep);
}
